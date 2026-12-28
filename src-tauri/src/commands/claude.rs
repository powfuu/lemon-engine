//! Optional Claude engine: drives the Claude Code CLI signed in with the user's Anthropic account.
//!
//! Works like the Codex engine: streamed turns (`stream-json`) that edit the project and run
//! commands, continued sessions (`--resume`), effort/model choice and a stop button.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::State;

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

fn candidates() -> Vec<PathBuf> {
    let mut v = Vec::new();
    #[cfg(not(windows))]
    if let Some(h) = home() {
        v.push(h.join(".local/bin/claude"));
        v.push(h.join(".npm-global/bin/claude"));
        v.push(h.join(".claude/local/claude"));
    }
    // Native installer on Windows.
    #[cfg(windows)]
    if let Some(h) = home() {
        v.push(h.join(".local/bin/claude.exe"));
    }
    let path = std::env::var_os("PATH").unwrap_or_default();
    for dir in std::env::split_paths(&path) {
        for name in if cfg!(windows) { &["claude.exe", "claude.cmd"][..] } else { &["claude"][..] } {
            v.push(dir.join(name));
        }
    }
    v
}

pub fn find_claude() -> Option<PathBuf> {
    candidates().into_iter().find(|p| p.is_file()).map(real_binary)
}

/// npm installs a `claude.cmd` launcher on Windows. Running a batch file is what broke the chat:
/// Rust refuses batch arguments with newlines, quotes or `%` (and cmd caps the line length), and
/// every chat prompt has them. Use the real `claude.exe` that the launcher calls instead.
fn real_binary(p: PathBuf) -> PathBuf {
    let is_cmd = p.extension().is_some_and(|e| e.eq_ignore_ascii_case("cmd"));
    if !is_cmd {
        return p;
    }
    p.parent()
        .map(|d| d.join("node_modules/@anthropic-ai/claude-code/bin/claude.exe"))
        .filter(|exe| exe.is_file())
        .unwrap_or(p)
}

fn run_out(bin: &Path, args: &[&str]) -> Option<String> {
    let o = crate::process::command(bin).args(args).stdin(Stdio::null()).output().ok()?;
    Some(format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeStatus {
    pub path: Option<String>,
    pub version: Option<String>,
    pub logged_in: bool,
    pub email: Option<String>,
    pub plan: Option<String>,
}

/// Binary presence, version and `claude auth status` (JSON) for the account.
#[tauri::command]
pub async fn claude_status() -> Result<ClaudeStatus, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(bin) = find_claude() else { return ClaudeStatus::default() };
        let version = run_out(&bin, &["--version"]).map(|s| s.trim().split_whitespace().next().unwrap_or("").to_string());
        let mut st = ClaudeStatus { path: Some(bin.to_string_lossy().into()), version, ..Default::default() };
        if let Some(out) = run_out(&bin, &["auth", "status"]) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(out.trim()) {
                st.logged_in = v.get("loggedIn").and_then(|x| x.as_bool()).unwrap_or(false);
                st.email = v.get("email").and_then(|x| x.as_str()).map(String::from);
                st.plan = v.get("subscriptionType").and_then(|x| x.as_str()).map(String::from);
            }
        }
        st
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct ClaudeModel {
    id: String,
    name: String,
}

/// Claude Code caches the exact models the signed-in account can use (id + display name). Reading it
/// gives the real list — the new Opus/Sonnet included — for the account engine, no API key needed.
fn catalog_models() -> Option<Vec<ClaudeModel>> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    let dir = PathBuf::from(home).join(".claude").join("cache").join("model-catalog");
    let newest = std::fs::read_dir(&dir)
        .ok()?
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().map(|x| x == "json").unwrap_or(false))
        .max_by_key(|e| e.metadata().and_then(|m| m.modified()).ok())?
        .path();
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(newest).ok()?).ok()?;
    let models = v.get("catalog")?.get("config")?.get("models")?.as_array()?;
    let out: Vec<ClaudeModel> = models
        .iter()
        .filter_map(|m| {
            let id = m.get("id")?.as_str()?.to_string();
            let name = m.get("name").and_then(|x| x.as_str()).unwrap_or(&id).to_string();
            Some(ClaudeModel { id, name })
        })
        .collect();
    (!out.is_empty()).then_some(out)
}

/// Every Claude model the account can use, from Claude Code's own catalog (preferred) or, failing
/// that, the stored Anthropic API key — so the picker shows new releases, never a hardcoded list.
#[tauri::command]
pub async fn claude_models() -> Result<Vec<ClaudeModel>, String> {
    if let Some(m) = catalog_models() {
        return Ok(m);
    }
    let Some(key) = super::secrets::secret_get("anthropic") else { return Ok(vec![]) };
    let r = reqwest::Client::new()
        .get("https://api.anthropic.com/v1/models?limit=100")
        .header("x-api-key", &key)
        .header("anthropic-version", "2023-06-01")
        .send()
        .await
        .map_err(|e| format!("No se pudo conectar con Anthropic: {}", e.without_url()))?;
    let status = r.status().as_u16();
    let body = r.text().await.map_err(|e| e.to_string())?;
    if status >= 400 {
        return Err(format!("Anthropic respondió {status}"));
    }
    let v: serde_json::Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    let mut rows: Vec<(String, String, String)> = v["data"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|m| {
                    let id = m["id"].as_str()?.to_string();
                    let name = m["display_name"].as_str().unwrap_or(&id).to_string();
                    let created = m["created_at"].as_str().unwrap_or("").to_string();
                    Some((id, name, created))
                })
                .collect()
        })
        .unwrap_or_default();
    rows.sort_by(|a, b| b.2.cmp(&a.2)); // newest first
    Ok(rows.into_iter().map(|(id, name, _)| ClaudeModel { id, name }).collect())
}

/// Opens the account sign-in (`claude auth login`) and waits for it to finish.
#[tauri::command]
pub async fn claude_login() -> Result<(), String> {
    let bin = find_claude().ok_or("Claude Code no está instalado")?;
    tauri::async_runtime::spawn_blocking(move || {
        let o = crate::process::command(&bin).args(["auth", "login"]).stdin(Stdio::null()).output().map_err(|e| e.to_string())?;
        if o.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&o.stderr).trim().to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Default, Clone)]
pub struct ClaudeRuns(Arc<Mutex<HashMap<String, u32>>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeRunArgs {
    pub run_id: String,
    pub root: String,
    pub studio: Option<String>,
    pub prompt: String,
    #[serde(default)]
    pub images: Vec<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    /// Claude Code session to continue (`--resume`); None starts a new one.
    pub session: Option<String>,
    /// Bill an Anthropic API key (from the keyring) instead of the signed-in Claude account.
    #[serde(default)]
    pub api_key: bool,
    /// The studio's Godot executable: exported as $GODOT (and its folder on PATH) for the agent.
    #[serde(default)]
    pub godot: Option<String>,
    /// This turn's result folder (see previews.rs), exported as $LEMON_PREVIEW.
    #[serde(default)]
    pub preview: Option<String>,
    #[serde(default)]
    pub image_model: Option<String>,
}

#[derive(Serialize)]
pub struct ClaudeExit {
    pub code: Option<i32>,
    pub killed: bool,
    pub stderr: String,
}

/// Arguments for one streamed, non-interactive Claude Code turn, like Codex's: full access, it
/// never asks (run Godot, tests, installs, any folder); the prompt itself goes on stdin.
/// Extra folders: the studio repo and attached images.
pub fn build_args(a: &ClaudeRunArgs, image_dir: Option<&Path>) -> Vec<String> {
    let mut v: Vec<String> = ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions"]
        .map(String::from)
        .to_vec();
    // Web access, like the ChatGPT desktop app: let the agent search the web and read any link the
    // user pastes (pages, docs, images, YouTube…) without a permission prompt. (Variadic, but it stops
    // at the next `--flag`, so --add-dir below is unaffected.)
    v.extend(["--allowedTools".into(), "Bash".into(), "WebSearch".into(), "WebFetch".into()]);
    if let Some(s) = a.studio.as_ref().filter(|s| !s.is_empty()) {
        v.extend(["--add-dir".into(), s.clone()]);
    }
    if let Some(d) = image_dir {
        v.extend(["--add-dir".into(), d.to_string_lossy().into()]);
    }
    if let Some(m) = a.model.as_ref().filter(|m| !m.is_empty()) {
        v.extend(["--model".into(), m.clone()]);
    }
    if let Some(e) = a.effort.as_ref().filter(|e| matches!(e.as_str(), "low" | "medium" | "high" | "xhigh" | "max")) {
        v.extend(["--effort".into(), e.clone()]);
    }
    if let Some(s) = a.session.as_ref().filter(|s| !s.is_empty()) {
        v.extend(["--resume".into(), s.clone()]);
    }
    v
}

/// Runs one Claude Code turn, sending every JSON event line to `sink`. Blocking.
pub fn run_claude(bin: &Path, runs: &ClaudeRuns, args: &ClaudeRunArgs, sink: &dyn Fn(String)) -> Result<ClaudeExit, String> {
    use std::io::{BufRead, BufReader, Write};
    let images = super::codex::write_images(&args.run_id, &args.images);
    let image_dir = images.first().and_then(|p| p.parent()).map(Path::to_path_buf);
    let mut prompt = args.prompt.clone();
    if !images.is_empty() {
        prompt.push_str("\n\n<imagenes_adjuntas>\nEl usuario adjuntó estas imágenes; míralas con la herramienta Read:\n");
        for p in &images {
            prompt.push_str(&format!("- {}\n", p.display()));
        }
        prompt.push_str("</imagenes_adjuntas>");
    }
    let mut cmd = crate::process::command(bin);
    super::codex::with_godot(&mut cmd, args.godot.as_deref());
    super::codex::with_preview(&mut cmd, args.preview.as_deref());
    super::codex::with_tools(&mut cmd, args.image_model.as_deref());
    if args.api_key {
        let key = super::secrets::secret_get("anthropic")
            .ok_or("Falta la API key de Anthropic (Ajustes → Cuentas)")?;
        cmd.env("ANTHROPIC_API_KEY", key);
    } else {
        // Account mode: a stray key in the environment would silently bill the API instead.
        cmd.env_remove("ANTHROPIC_API_KEY");
    }
    cmd.args(build_args(args, image_dir.as_deref()))
        .current_dir(&args.root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("No se pudo iniciar Claude: {e}"))?;
    runs.0.lock().unwrap().insert(args.run_id.clone(), child.id());
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(prompt.as_bytes());
    } // dropped → stdin closed, Claude starts the turn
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
    Ok(ClaudeExit { code: status.code(), killed, stderr })
}

/// One streamed Claude Code turn in the game folder (events on `on_event`, one JSON per line).
#[tauri::command]
pub async fn claude_run(state: State<'_, ClaudeRuns>, args: ClaudeRunArgs, on_event: Channel<String>) -> Result<ClaudeExit, String> {
    let bin = find_claude().ok_or("Claude Code no está instalado")?;
    if !Path::new(&args.root).join("project.godot").is_file() {
        return Err("La carpeta del juego no es un proyecto de Godot".into());
    }
    let runs = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || run_claude(&bin, &runs, &args, &|l| { let _ = on_event.send(l); }))
        .await
        .map_err(|e| e.to_string())?
}

/// Stops a running Claude turn (whole process tree).
#[tauri::command]
pub fn claude_kill(state: State<'_, ClaudeRuns>, run_id: String) {
    let Some(pid) = state.0.lock().unwrap().remove(&run_id) else { return };
    #[cfg(unix)]
    let _ = crate::process::command("kill").args(["-TERM", &format!("-{pid}")]).output();
    #[cfg(windows)]
    let _ = crate::process::command("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).output();
}

#[cfg(test)]
mod real_binary_tests {
    use super::real_binary;

    #[test]
    fn npm_launcher_resolves_to_the_real_exe() {
        let dir = tempfile::tempdir().unwrap();
        let cmd = dir.path().join("claude.cmd");
        std::fs::write(&cmd, "@echo off").unwrap();
        // No exe next to it: keep the launcher.
        assert_eq!(real_binary(cmd.clone()), cmd);
        let exe = dir.path().join("node_modules/@anthropic-ai/claude-code/bin/claude.exe");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(&exe, "").unwrap();
        assert_eq!(real_binary(cmd), exe);
        // Anything that is not a .cmd is used as is.
        let native = dir.path().join("claude.exe");
        assert_eq!(real_binary(native.clone()), native);
    }
}

#[cfg(test)]
mod real_run {
    use super::*;

    /// Real run against the installed Claude Code (needs network + sign-in):
    /// `cargo test claude_real -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn claude_real_two_turns_edit_and_resume() {
        let bin = find_claude().expect("Claude Code instalado");
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("project.godot"), "config_version=5\n").unwrap();
        let runs = ClaudeRuns::default();
        let lines = Mutex::new(Vec::<String>::new());
        let mut args = ClaudeRunArgs {
            run_id: "t1".into(),
            root: dir.path().to_string_lossy().into(),
            studio: None,
            prompt: "Crea el archivo nota.txt con el texto hola y ejecuta el comando: echo listo. Responde en una frase.".into(),
            images: vec![],
            model: Some("haiku".into()),
            effort: Some("low".into()),
            session: None,
            api_key: false,
            godot: None,
            preview: None,
            image_model: None,
        };
        let exit = run_claude(&bin, &runs, &args, &|l| lines.lock().unwrap().push(l)).unwrap();
        assert_eq!(exit.code, Some(0), "stderr: {}", exit.stderr);
        assert_eq!(std::fs::read_to_string(dir.path().join("nota.txt")).unwrap().trim(), "hola");
        let all = lines.lock().unwrap().join("\n");
        assert!(all.contains("\"Bash\""), "ran a command");
        let session = all.lines().find_map(|l| {
            let v: serde_json::Value = serde_json::from_str(l).ok()?;
            (v["type"] == "system" && v["subtype"] == "init").then(|| v["session_id"].as_str().map(String::from)).flatten()
        }).expect("session id");
        // Second turn continues the same conversation.
        lines.lock().unwrap().clear();
        args.run_id = "t2".into();
        args.session = Some(session.clone());
        args.prompt = "¿Qué texto pusiste en nota.txt? Responde solo con esa palabra.".into();
        let exit = run_claude(&bin, &runs, &args, &|l| lines.lock().unwrap().push(l)).unwrap();
        assert_eq!(exit.code, Some(0), "stderr: {}", exit.stderr);
        let all = lines.lock().unwrap().join("\n");
        assert!(all.contains(&session), "resumed the same session");
        assert!(all.to_lowercase().contains("hola"), "remembered the first turn");
    }
}
