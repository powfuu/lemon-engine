//! "Cuenta de ChatGPT (vía Codex)": runs OpenAI's own Codex CLI, signed in with the user's ChatGPT
//! plan, as the assistant's engine. Lemon Studio never reads or reuses Codex's credentials; it only
//! launches the official CLI (`codex exec --json`) and streams its JSONL events to the chat.

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use tauri::{ipc::Channel, State};

#[derive(Default, Clone)]
pub struct CodexRuns(Arc<Mutex<HashMap<String, u32>>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexStatus {
    /// Executable found (None = not installed).
    pub path: Option<String>,
    pub version: Option<String>,
    /// "chatgpt" | "apikey" | "none"
    pub login: String,
    /// Models Codex lists for this account (from its local cache).
    pub models: Vec<String>,
    /// Model set in ~/.codex/config.toml, if any.
    pub default_model: Option<String>,
    pub default_effort: Option<String>,
    pub efforts: HashMap<String, ModelEffort>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexRunArgs {
    pub run_id: String,
    pub root: String,
    pub studio: Option<String>,
    pub prompt: String,
    /// data: URLs attached to the message.
    #[serde(default)]
    pub images: Vec<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub fast: Option<bool>,
    /// Codex thread to continue (None = new conversation).
    pub session: Option<String>,
    /// The studio's Godot executable: exported as $GODOT (and its folder on PATH) for the agent.
    #[serde(default)]
    pub godot: Option<String>,
    /// This turn's result folder (see previews.rs), exported as $LEMON_PREVIEW.
    #[serde(default)]
    pub preview: Option<String>,
    /// Image model for `lemon-image` (the sprites model in Ajustes).
    #[serde(default)]
    pub image_model: Option<String>,
}

#[derive(Serialize)]
pub struct CodexExit {
    code: Option<i32>,
    killed: bool,
    /// Last stderr lines (diagnostics when the process fails before emitting events).
    stderr: String,
}

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

fn codex_home() -> Option<PathBuf> {
    std::env::var_os("CODEX_HOME").map(PathBuf::from).or_else(|| home().map(|h| h.join(".codex")))
}

/// Where Codex usually lives: inside the ChatGPT desktop app, npm/Homebrew installs, or PATH.
fn candidates() -> Vec<PathBuf> {
    let mut v = Vec::new();
    #[cfg(target_os = "macos")]
    {
        v.push(PathBuf::from("/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"));
        if let Some(h) = home() {
            v.push(h.join("Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"));
        }
        v.push(PathBuf::from("/opt/homebrew/bin/codex"));
        v.push(PathBuf::from("/usr/local/bin/codex"));
    }
    #[cfg(windows)]
    {
        if let Some(l) = std::env::var_os("LOCALAPPDATA") {
            v.push(PathBuf::from(&l).join("Programs").join("ChatGPT").join("resources").join("codex-cli").join("bin").join("codex.exe"));
        }
        // The current ChatGPT/Codex desktop app is packaged as an MSIX app. Its bundled CLI
        // lives under the versioned WindowsApps folder, which is not necessarily on Lemon's PATH.
        if let Ok(packages) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
            .open_subkey(r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages")
        {
            for package in packages.enum_keys().flatten().filter(|n| n.starts_with("OpenAI.Codex_")) {
                if let Ok(key) = packages.open_subkey(package) {
                    if let Ok(root) = key.get_value::<String, _>("PackageRootFolder") {
                        let root = PathBuf::from(root);
                        v.push(root.join("app/resources/codex.exe"));
                        v.push(root.join("app/resources/codex-cli/bin/codex.exe"));
                    }
                }
            }
        }
        if let Some(a) = std::env::var_os("APPDATA") {
            v.push(PathBuf::from(&a).join("npm").join("codex.cmd"));
        }
    }
    #[cfg(not(windows))]
    if let Some(h) = home() {
        v.push(h.join(".npm-global/bin/codex"));
        v.push(h.join(".local/bin/codex"));
    }
    #[cfg(windows)]
    let path = crate::process::fresh_path().map(std::ffi::OsString::from).unwrap_or_else(|| std::env::var_os("PATH").unwrap_or_default());
    #[cfg(not(windows))]
    let path = std::env::var_os("PATH").unwrap_or_default();
    for dir in std::env::split_paths(&path) {
        for name in if cfg!(windows) { &["codex.exe", "codex.cmd"][..] } else { &["codex"][..] } {
            v.push(dir.join(name));
        }
    }
    v
}

pub fn find_codex() -> Option<PathBuf> {
    candidates().into_iter().find(|p| p.is_file())
}

/// `codex login status` output → "chatgpt" | "apikey" | "none".
pub fn parse_login(out: &str) -> &'static str {
    let o = out.to_ascii_lowercase();
    if o.contains("not logged in") {
        "none"
    } else if o.contains("chatgpt") {
        "chatgpt"
    } else if o.contains("api key") || o.contains("apikey") {
        "apikey"
    } else {
        "none"
    }
}

/// Visible model slugs from Codex's models cache (`visibility: "list"`), keeping its order.
pub fn parse_models(cache: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(cache) else { return vec![] };
    v.get("models")
        .and_then(|m| m.as_array())
        .map(|a| {
            a.iter()
                .filter(|m| m.get("visibility").and_then(|x| x.as_str()).unwrap_or("list") == "list")
                .filter_map(|m| m.get("slug").or_else(|| m.get("id")).and_then(|x| x.as_str()).map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Serialize)]
pub struct ModelEffort {
    fast: bool,
    levels: Vec<String>,
    default: Option<String>,
}

fn model_efforts(cache: &str) -> HashMap<String, ModelEffort> {
    let Ok(data) = serde_json::from_str::<serde_json::Value>(cache) else { return HashMap::new() };
    data["models"].as_array().into_iter().flatten().filter_map(|m| {
        let slug = m["slug"].as_str().or_else(|| m["id"].as_str())?;
        let levels = m["supported_reasoning_levels"].as_array()?.iter()
            .filter_map(|l| l["effort"].as_str().or_else(|| l.as_str()))
            .map(String::from).collect();
        let fast = m["additional_speed_tiers"].as_array().into_iter().flatten().any(|v| v == "fast") ||
            m["service_tiers"].as_array().into_iter().flatten().any(|v| matches!(v["id"].as_str(), Some("fast" | "priority")));
        Some((slug.into(), ModelEffort { fast, levels, default: m["default_reasoning_level"].as_str().map(String::from) }))
    }).collect()
}

fn config_value(cfg: &str, key: &str) -> Option<String> {
    cfg.lines().map(str::trim).take_while(|l| !l.starts_with('[')).find_map(|l| {
        let (name, value) = l.split_once('=')?;
        if name.trim() != key { return None; }
        let value = value.split('#').next()?.trim().trim_matches(['"', '\'']);
        (!value.is_empty()).then(|| value.to_string())
    })
}

fn default_model(cfg: &str) -> Option<String> {
    config_value(cfg, "model")
}

fn run_out(bin: &Path, args: &[&str]) -> Option<String> {
    let o = crate::process::command(bin).args(args).stdin(Stdio::null()).output().ok()?;
    Some(format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
}

#[tauri::command]
pub async fn codex_status() -> Result<CodexStatus, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(bin) = find_codex() else {
            return CodexStatus { path: None, version: None, login: "none".into(), models: vec![], default_model: None, default_effort: None, efforts: HashMap::new() };
        };
        let version = run_out(&bin, &["--version"]).map(|s| s.trim().replace("codex-cli ", ""));
        let login = run_out(&bin, &["login", "status"]).map_or("none", |o| parse_login(&o)).to_string();
        let ch = codex_home();
        let cache = ch.as_ref().and_then(|h| std::fs::read_to_string(h.join("models_cache.json")).ok()).unwrap_or_default();
        let models = parse_models(&cache);
        let efforts = model_efforts(&cache);
        let cfg = ch.and_then(|h| std::fs::read_to_string(h.join("config.toml")).ok()).unwrap_or_default();
        let default_model = default_model(&cfg);
        let default_effort = config_value(&cfg, "model_reasoning_effort");
        CodexStatus { path: Some(bin.to_string_lossy().into()), version, login, models, default_model, default_effort, efforts }
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct LimitWindow {
    pub used_percent: f64,
    pub window_minutes: u64,
    /// Unix seconds.
    pub resets_at: u64,
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CodexLimits {
    pub plan: Option<String>,
    /// Short window (usually 5 h).
    pub primary: Option<LimitWindow>,
    /// Long window (usually weekly).
    pub secondary: Option<LimitWindow>,
    pub session_tokens: u64,
    /// Unix seconds of the record.
    pub updated_at: Option<String>,
}

fn window(v: &serde_json::Value) -> Option<LimitWindow> {
    Some(LimitWindow {
        used_percent: v.get("used_percent")?.as_f64()?,
        window_minutes: v.get("window_minutes").and_then(|x| x.as_u64()).unwrap_or(0),
        resets_at: v.get("resets_at").and_then(|x| x.as_u64()).unwrap_or(0),
    })
}

/// Latest `token_count` record of a Codex session log (rate limits + session tokens).
pub fn parse_limits(log: &str) -> Option<CodexLimits> {
    log.lines().rev().filter(|l| l.contains("\"rate_limits\"")).find_map(|l| {
        let v: serde_json::Value = serde_json::from_str(l).ok()?;
        let p = v.get("payload")?;
        let rl = p.get("rate_limits")?;
        let primary = rl.get("primary").and_then(window);
        let secondary = rl.get("secondary").and_then(window);
        // The newest token_count event can carry rate_limits with null windows (credits-only /
        // transient). Skip it and keep scanning back so the last real usage % still shows.
        if primary.is_none() && secondary.is_none() {
            return None;
        }
        Some(CodexLimits {
            plan: rl.get("plan_type").and_then(|x| x.as_str()).map(String::from),
            primary,
            secondary,
            session_tokens: p.pointer("/info/total_token_usage/total_tokens").and_then(|x| x.as_u64()).unwrap_or(0),
            updated_at: v.get("timestamp").and_then(|x| x.as_str()).map(String::from),
        })
    })
}

/// Last `rate_limits` record in a session log, reading only its tail (logs can be tens of MB).
fn limits_from_log(path: &Path) -> Option<CodexLimits> {
    const TAIL: u64 = 512 * 1024;
    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    file.seek(SeekFrom::Start(len.saturating_sub(TAIL))).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    parse_limits(&String::from_utf8_lossy(&bytes))
}

/// Most recent `rate_limits` record across the newest session logs. The newest file can be an
/// empty/imported session without token counts; only looking at it left the usage panel stale.
fn limits_from_sessions(sessions: &Path) -> Option<CodexLimits> {
    const RECENT: usize = 8;
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
    let mut stack = vec![sessions.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.extension().is_some_and(|x| x == "jsonl") {
                if let Ok(modified) = entry.metadata().and_then(|m| m.modified()) {
                    files.push((modified, path));
                }
            }
        }
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));
    files
        .into_iter()
        .take(RECENT)
        .filter_map(|(_, path)| limits_from_log(&path))
        .max_by(|a, b| a.updated_at.cmp(&b.updated_at))
}

/// Plan usage as Codex last reported it (no network, no credentials).
#[tauri::command]
pub async fn codex_limits() -> Result<Option<CodexLimits>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let sessions = codex_home()?.join("sessions");
        limits_from_sessions(&sessions)
    })
    .await
    .map_err(|e| e.to_string())
}

/// Opens Codex's own ChatGPT sign-in (browser) and waits for it to finish (max 10 min).
#[tauri::command]
pub async fn codex_login() -> Result<(), String> {
    let bin = find_codex().ok_or("Codex no está instalado")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut child = crate::process::command(&bin).arg("login").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(600);
        loop {
            if let Some(s) = child.try_wait().map_err(|e| e.to_string())? {
                return if s.success() { Ok(()) } else { Err("No se completó el inicio de sesión".into()) };
            }
            if std::time::Instant::now() > deadline {
                let _ = child.kill();
                return Err("Tiempo de inicio de sesión agotado".into());
            }
            std::thread::sleep(std::time::Duration::from_millis(300));
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Gives an agent process its turn's result folder as `$LEMON_PREVIEW` (videos, images, proposed files).
pub fn with_preview(cmd: &mut std::process::Command, dir: Option<&str>) {
    if let Some(d) = dir.filter(|d| !d.is_empty()) { cmd.env("LEMON_PREVIEW", d); }
}

/// `$LEMON_TOOLS`: this executable, for `"$LEMON_TOOLS" lemon-image …` (agent_tools.rs).
pub fn with_tools(cmd: &mut std::process::Command, image_model: Option<&str>) {
    if let Ok(me) = std::env::current_exe() { cmd.env("LEMON_TOOLS", me); }
    if let Some(m) = image_model.filter(|m| !m.is_empty()) { cmd.env("LEMON_IMAGE_MODEL", m); }
    if let Some(b) = crate::blender::current() { cmd.env(crate::blender::ENV, b); }
}

/// Gives an agent process the studio's Godot as `$GODOT`: this same executable in proxy mode
/// (godot_proxy.rs), which queues agent Godots, keeps their windows from stealing the focus and
/// kills them with the command. Falls back to the real Godot if the executable path is unknown.
pub fn with_godot(cmd: &mut std::process::Command, godot: Option<&str>) {
    let Some(g) = godot.filter(|g| !g.is_empty() && std::path::Path::new(g).is_file()) else { return };
    match std::env::current_exe() {
        Ok(me) => {
            cmd.env("GODOT", me);
            cmd.env(crate::godot_proxy::REAL, g);
        }
        Err(_) => { cmd.env("GODOT", g); }
    }
}

/// Arguments for `codex exec` (new thread) or `codex exec resume` (continuing one).
/// Full access, like the Codex app: the agent may run anything it needs (Godot with a window, tests,
/// installs, other folders) and never stops to ask for approval. The sandbox blocked Godot itself
/// on Windows (its cache and settings live in AppData).
pub fn build_args(a: &CodexRunArgs, images: &[PathBuf]) -> Vec<String> {
    let mut v: Vec<String> = vec!["exec".into()];
    if a.session.is_some() {
        v.push("resume".into());
    }
    v.extend(["--json", "--skip-git-repo-check"].map(String::from));
    v.extend(["-c".into(), "approval_policy=\"never\"".into()]);
    v.extend(["-c".into(), "sandbox_mode=\"danger-full-access\"".into()]);
    // Web access, like the ChatGPT desktop app: search the web and read any link the user pastes.
    v.extend(["-c".into(), "web_search=\"live\"".into()]);
    if a.session.is_none() {
        v.extend(["-C".into(), a.root.clone()]);
    }
    if let Some(m) = a.model.as_ref().filter(|m| !m.is_empty()) {
        v.extend(["-m".into(), m.clone()]);
    }
    if let Some(fast) = a.fast {
        let tier = if fast { "fast" } else { "default" };
        v.extend(["-c".into(), format!("service_tier=\"{tier}\"")]);
    }
    if let Some(level) = &a.effort {
        v.extend(["-c".into(), format!("model_reasoning_effort={}", serde_json::json!(level))]);
    }
    for i in images {
        v.extend(["-i".into(), i.to_string_lossy().into()]);
    }
    if let Some(s) = &a.session {
        v.push(s.clone());
    }
    v.push("-".into()); // prompt from stdin
    v
}

/// Saves data: URL images to temp files for `-i`.
pub(crate) fn write_images(run_id: &str, images: &[String]) -> Vec<PathBuf> {
    let dir = std::env::temp_dir().join("lemon-engine-codex");
    let _ = std::fs::create_dir_all(&dir);
    images
        .iter()
        .enumerate()
        .filter_map(|(i, url)| {
            let (head, b64) = url.split_once(",")?;
            let ext = if head.contains("jpeg") || head.contains("jpg") { "jpg" } else if head.contains("webp") { "webp" } else { "png" };
            let bytes = base64::engine::general_purpose::STANDARD.decode(b64).ok()?;
            let safe: String = run_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
            let p = dir.join(format!("{safe}-{i}.{ext}"));
            std::fs::write(&p, bytes).ok()?;
            Some(p)
        })
        .collect()
}

/// Runs one Codex turn, sending every JSON event line to `sink`. Blocking.
pub fn run_codex(bin: &Path, runs: &CodexRuns, args: &CodexRunArgs, sink: &dyn Fn(String)) -> Result<CodexExit, String> {
    let images = write_images(&args.run_id, &args.images);
    let mut cmd = crate::process::command(bin);
    cmd.args(build_args(args, &images)).current_dir(&args.root).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    with_godot(&mut cmd, args.godot.as_deref());
    with_preview(&mut cmd, args.preview.as_deref());
    with_tools(&mut cmd, args.image_model.as_deref());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("No se pudo iniciar Codex: {e}"))?;
    runs.0.lock().unwrap().insert(args.run_id.clone(), child.id());
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(args.prompt.as_bytes());
    } // dropped → stdin closed, Codex starts the turn
    let err_tail = Arc::new(Mutex::new(String::new()));
    let e2 = err_tail.clone();
    let stderr = child.stderr.take();
    let err_thread = std::thread::spawn(move || {
        if let Some(s) = stderr {
            for l in BufReader::new(s).lines().map_while(Result::ok) {
                let mut t = e2.lock().unwrap();
                t.push_str(&l);
                t.push('\n');
                if t.len() > 4000 {
                    let cut = (t.len() - 4000..t.len()).find(|&i| t.is_char_boundary(i)).unwrap_or(0);
                    t.drain(..cut);
                }
            }
        }
    });
    if let Some(out) = child.stdout.take() {
        for line in BufReader::new(out).lines().map_while(Result::ok) {
            if line.trim_start().starts_with('{') {
                sink(line);
            }
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let _ = err_thread.join();
    let killed = runs.0.lock().unwrap().remove(&args.run_id).is_none();
    for p in images {
        let _ = std::fs::remove_file(p);
    }
    let stderr = err_tail.lock().unwrap().clone();
    Ok(CodexExit { code: status.code(), killed, stderr })
}

#[tauri::command]
pub async fn codex_run(state: State<'_, CodexRuns>, args: CodexRunArgs, on_event: Channel<String>) -> Result<CodexExit, String> {
    let bin = find_codex().ok_or("Codex no está instalado. Instala la app ChatGPT o el CLI de Codex.")?;
    if !Path::new(&args.root).join("project.godot").is_file() {
        return Err("La carpeta del juego no es un proyecto de Godot".into());
    }
    let runs = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || run_codex(&bin, &runs, &args, &|l| { let _ = on_event.send(l); }))
        .await
        .map_err(|e| e.to_string())?
}

/// Stops a running Codex turn (whole process tree).
#[tauri::command]
pub fn codex_kill(state: State<'_, CodexRuns>, run_id: String) {
    let Some(pid) = state.0.lock().unwrap().remove(&run_id) else { return };
    #[cfg(unix)]
    let _ = crate::process::command("kill").args(["-TERM", &format!("-{pid}")]).output();
    #[cfg(windows)]
    let _ = crate::process::command("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).output();
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Real run against the installed Codex (needs network + ChatGPT sign-in):
    /// `cargo test codex_real -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn codex_real_two_turns_edit_inside_project() {
        let bin = find_codex().expect("codex instalado");
        let dir = std::env::temp_dir().join(format!("lemon-codex-e2e-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("project.godot"), "config_version=5\n").unwrap();
        let runs = CodexRuns::default();
        let lines = Arc::new(Mutex::new(Vec::<String>::new()));
        let l2 = lines.clone();
        let sink = move |l: String| l2.lock().unwrap().push(l);
        let mut a = CodexRunArgs { run_id: "e2e1".into(), root: dir.to_string_lossy().into(), studio: None, prompt: "Crea scripts/hola.gd con: extends Node. Responde: ok".into(), images: vec![], model: None, effort: None, fast: None, session: None, godot: None, preview: None, image_model: None };
        let exit = run_codex(&bin, &runs, &a, &sink).unwrap();
        assert_eq!(exit.code, Some(0), "stderr: {}", exit.stderr);
        assert!(dir.join("scripts/hola.gd").is_file(), "Codex escribió dentro del proyecto");
        let session = lines.lock().unwrap().iter().find_map(|l| {
            let v: serde_json::Value = serde_json::from_str(l).ok()?;
            (v["type"] == "thread.started").then(|| v["thread_id"].as_str().unwrap().to_string())
        }).expect("thread id");
        a.run_id = "e2e2".into();
        a.session = Some(session);
        a.prompt = "Añade una línea al final de scripts/hola.gd con: # segunda. Responde: ok".into();
        let exit = run_codex(&bin, &runs, &a, &sink).unwrap();
        assert_eq!(exit.code, Some(0), "stderr: {}", exit.stderr);
        assert!(std::fs::read_to_string(dir.join("scripts/hola.gd")).unwrap().contains("# segunda"));
        println!("eventos: {}", lines.lock().unwrap().len());
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn args(session: Option<&str>) -> CodexRunArgs {
        CodexRunArgs {
            run_id: "r1".into(),
            root: "/g/juego".into(),
            studio: Some("/s/estudio".into()),
            prompt: "hola".into(),
            images: vec![],
            model: Some("gpt-6.3-astra".into()),
            effort: None,
            fast: None,
            session: session.map(String::from),
            godot: None,
            preview: None,
            image_model: None,
        }
    }

    // lemon-codex-AC-1
    #[test]
    fn new_thread_args_confine_writes_and_read_prompt_from_stdin() {
        let v = build_args(&args(None), &[PathBuf::from("/t/a.png")]);
        let s = v.join(" ");
        assert_eq!(v[0], "exec");
        assert!(!v.contains(&"resume".to_string()));
        assert!(s.contains("--json") && s.contains("--skip-git-repo-check"));
        assert!(s.contains("approval_policy=\"never\"") && s.contains("sandbox_mode=\"danger-full-access\""));
        assert!(s.contains("web_search=\"live\""));
        assert!(s.contains("-C /g/juego") && s.contains("-m gpt-6.3-astra") && s.contains("-i /t/a.png"));
        assert_eq!(v.last().unwrap(), "-");
    }

    // lemon-codex-AC-1
    #[test]
    fn effort_is_explicit_only_when_selected() {
        for session in [None, Some("abc")] {
            let mut a = args(session);
            assert!(!build_args(&a, &[]).join(" ").contains("model_reasoning_effort"));
            a.fast = Some(true);
            assert!(build_args(&a, &[]).join(" ").contains(r#"-c service_tier="fast""#));
            a.fast = Some(false);
            assert!(build_args(&a, &[]).join(" ").contains(r#"-c service_tier="default""#));
            a.effort = Some("xhigh".into());
            assert!(build_args(&a, &[]).join(" ").contains(r#"-c model_reasoning_effort="xhigh""#));
        }
        let cache = r#"{"models":[{"slug":"m","default_reasoning_level":"low","supported_reasoning_levels":[{"effort":"low"},{"effort":"high"}]}]}"#;
        assert_eq!(model_efforts(cache)["m"].levels, ["low", "high"]);
        assert_eq!(config_value("model_reasoning_effort = 'high' # test", "model_reasoning_effort").as_deref(), Some("high"));
        assert_eq!(config_value("[profiles.test]\nmodel_reasoning_effort='low'", "model_reasoning_effort"), None);
    }

    #[test]
    fn resume_args_continue_the_session() {
        let v = build_args(&args(Some("01abc")), &[]);
        assert_eq!(&v[..2], &["exec".to_string(), "resume".to_string()]);
        assert_eq!(&v[v.len() - 2..], &["01abc".to_string(), "-".to_string()]);
        assert!(!v.contains(&"-C".to_string()), "resume has no -C; cwd is set on the process");
    }

    // lemon-codex-AC-4
    #[test]
    fn parses_latest_rate_limits() {
        let log = concat!(
            r#"{"timestamp":"t1","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":10}},"rate_limits":{"primary":{"used_percent":5.0,"window_minutes":300,"resets_at":1},"plan_type":"plus"}}}"#, "\n",
            r#"{"timestamp":"t2","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":99}},"rate_limits":{"primary":{"used_percent":18.0,"window_minutes":300,"resets_at":1797684370},"secondary":{"used_percent":7.0,"window_minutes":10080,"resets_at":1798190682},"plan_type":"plus"}}}"#, "\n",
            r#"{"type":"response_item","payload":{}}"#
        );
        let l = parse_limits(log).unwrap();
        assert_eq!(l.plan.as_deref(), Some("plus"));
        assert_eq!(l.primary, Some(LimitWindow { used_percent: 18.0, window_minutes: 300, resets_at: 1797684370 }));
        assert_eq!(l.secondary.unwrap().window_minutes, 10080);
        assert_eq!(l.session_tokens, 99);
        assert_eq!(parse_limits("nada"), None);
    }

    // usage-web-fps-AC-4
    #[test]
    fn skips_newest_record_with_null_windows() {
        // Real Codex logs: the very last token_count can carry rate_limits with null windows
        // (credits-only). parse_limits must fall back to the last record that has real windows.
        let log = concat!(
            r#"{"timestamp":"t1","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":100}},"rate_limits":{"primary":{"used_percent":88.0,"window_minutes":300,"resets_at":1},"plan_type":"premium"}}}"#, "\n",
            r#"{"timestamp":"t2","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":120}},"rate_limits":{"limit_id":"premium","primary":null,"secondary":null,"credits":{"has_credits":false,"balance":"0"},"plan_type":null}}}"#, "\n"
        );
        let l = parse_limits(log).unwrap();
        assert_eq!(l.primary.unwrap().used_percent, 88.0);
        assert_eq!(l.plan.as_deref(), Some("premium"));
    }

    // usage-web-fps-AC-3
    #[test]
    fn latest_limits_skips_newest_without_limits() {
        let dir = std::env::temp_dir().join(format!("lemon-limits-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("2026/12/22")).unwrap();
        std::fs::create_dir_all(dir.join("2026/12/23")).unwrap();
        std::fs::write(dir.join("2026/12/22/a.jsonl"), concat!(
            r#"{"timestamp":"2026-12-22T15:30:02.908Z","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":42}},"rate_limits":{"primary":{"used_percent":91.0,"window_minutes":10080,"resets_at":1798321994},"plan_type":"prolite"}}}"#, "\n"
        )).unwrap();
        std::fs::write(dir.join("2026/12/23/b.jsonl"),
            r#"{"timestamp":"2026-12-23T09:00:00Z","type":"session_meta","payload":{}}"#).unwrap();
        let l = limits_from_sessions(&dir).unwrap();
        assert_eq!(l.session_tokens, 42);
        assert_eq!(l.plan.as_deref(), Some("prolite"));
        assert_eq!(l.primary.unwrap().used_percent, 91.0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // usage-web-fps-AC-3
    #[test]
    fn latest_limits_compares_timestamps_across_sessions() {
        let dir = std::env::temp_dir().join(format!("lemon-limits-ts-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let rec = |ts: &str, tokens: u64| format!(
            r#"{{"timestamp":"{ts}","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"total_tokens":{tokens}}}}},"rate_limits":{{"primary":{{"used_percent":10.0,"window_minutes":300,"resets_at":1}},"plan_type":"plus"}}}}}}"#
        );
        // Archivo escrito primero pero con registro más reciente.
        std::fs::write(dir.join("a.jsonl"), rec("2026-12-23T10:00:00Z", 77)).unwrap();
        // Archivo con mtime más nuevo pero registro más antiguo.
        std::fs::write(dir.join("b.jsonl"), rec("2026-12-22T10:00:00Z", 11)).unwrap();
        let l = limits_from_sessions(&dir).unwrap();
        assert_eq!(l.session_tokens, 77);
        assert_eq!(l.updated_at.as_deref(), Some("2026-12-23T10:00:00Z"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    // lemon-codex-AC-2
    #[test]
    fn parses_login_models_and_default_model() {
        assert_eq!(parse_login("Logged in using ChatGPT"), "chatgpt");
        assert_eq!(parse_login("Logged in using an API key - sk-***"), "apikey");
        assert_eq!(parse_login("Not logged in"), "none");
        let cache = r#"{"models":[{"slug":"gpt-6.3-astra","visibility":"list"},{"slug":"gpt-reserve","visibility":"hide"},{"slug":"gpt-6-luna","visibility":"list"}]}"#;
        assert_eq!(parse_models(cache), vec!["gpt-6.3-astra", "gpt-6-luna"]);
        assert_eq!(parse_models("nope"), Vec::<String>::new());
        assert_eq!(default_model("notify = []\nmodel = \"gpt-6.3-astra\"\n"), Some("gpt-6.3-astra".into()));
        assert_eq!(default_model("model_reasoning_effort = \"low\"\n"), None);
    }
}
