//! Godot binary detection and headless web export.
pub mod native;
pub mod variant;
#[cfg(target_os = "macos")]
pub mod embed_macos;
pub mod watch;
#[cfg(windows)]
pub mod embed_windows;

use serde::Serialize;
use std::path::Path;
#[cfg(target_os = "macos")]
use std::path::PathBuf;

#[derive(Serialize)]
pub struct GodotInfo {
    pub path: String,
    pub version: String,
}

/// Parses "4.3.stable.official.77dcf97d8" into (major, minor).
pub fn parse_version(s: &str) -> Option<(u32, u32)> {
    let mut it = s.trim().split('.');
    let major = it.next()?.parse().ok()?;
    let minor = it.next()?.parse().ok()?;
    Some((major, minor))
}

pub fn check_version(s: &str) -> Result<(), String> {
    match parse_version(s) {
        Some(v) if v >= (4, 3) => Ok(()),
        _ => Err(format!("Se necesita Godot 4.3 o superior (tienes {})", s.trim())),
    }
}

pub fn has_web_preset(cfg: &str) -> bool {
    cfg.lines().any(|l| l.trim() == "name=\"Web\"")
}

/// `cfg` plus a "Web" export preset (next free index, Godot fills the remaining options with defaults).
/// No thread support, so the export runs without cross-origin-isolation headers.
pub fn with_web_preset(cfg: &str) -> String {
    let next = cfg
        .lines()
        .filter_map(|l| l.trim().strip_prefix("[preset.")?.strip_suffix(']')?.parse::<u32>().ok())
        .max()
        .map_or(0, |n| n + 1);
    let mut out = cfg.trim_end().to_string();
    if !out.is_empty() { out.push_str("\n\n"); }
    out.push_str(&format!(
        "[preset.{next}]\n\nname=\"Web\"\nplatform=\"Web\"\nrunnable=true\nexport_filter=\"all_resources\"\ninclude_filter=\"\"\nexclude_filter=\"\"\nexport_path=\"\"\n\n[preset.{next}.options]\n\nvariant/thread_support=false\n"
    ));
    out
}

fn run_godot(cmd: &mut std::process::Command, seconds: u64, phase: &str) -> Result<std::process::Output, String> {
    use std::{io::{Read, Seek}, time::{Duration, Instant}};
    // Files avoid blocked pipes when importing a large project.
    let log = || tempfile::tempfile().map_err(|e| e.to_string());
    let (mut stdout, mut stderr) = (log()?, log()?);
    let mut child = cmd.stdout(stdout.try_clone().map_err(|e| e.to_string())?)
        .stderr(stderr.try_clone().map_err(|e| e.to_string())?)
        .stdin(std::process::Stdio::null()).spawn().map_err(|e| format!("{phase}: {e}"))?;
    let start = Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait().map_err(|e| e.to_string())? { break s; }
        if start.elapsed() >= Duration::from_secs(seconds) {
            child.kill().map_err(|e| e.to_string())?;
            let _ = child.wait();
            return Err(format!("{phase}: Godot no terminó en {seconds} s. Comprueba el espacio libre y pulsa Jugar para reintentar."));
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    let read = |file: &mut std::fs::File| -> Result<Vec<u8>, String> {
        let mut bytes = Vec::new();
        file.rewind().and_then(|_| file.read_to_end(&mut bytes)).map_err(|e| e.to_string())?;
        Ok(bytes)
    };
    Ok(std::process::Output { status, stdout: read(&mut stdout)?, stderr: read(&mut stderr)? })
}

fn version_of(bin: &str) -> Result<String, String> {
    let out = run_godot(crate::process::command(bin).arg("--version"), 15, "Detección de Godot")?;
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if v.is_empty() {
        return Err(format!("«{bin}» no parece ser Godot"));
    }
    Ok(v)
}

/// Executable inside a macOS `.app` bundle (Contents/MacOS/Godot, else the first file there).
fn app_binary(app: &Path) -> Option<String> {
    if app.extension().and_then(|e| e.to_str()) != Some("app") {
        return None;
    }
    let dir = app.join("Contents/MacOS");
    let bin = dir.join("Godot");
    if bin.is_file() {
        return Some(bin.to_string_lossy().into_owned());
    }
    std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).find(|p| p.is_file()).map(|p| p.to_string_lossy().into_owned())
}

fn candidates(configured: &str) -> Vec<String> {
    let mut v = Vec::new();
    if !configured.is_empty() {
        v.push(app_binary(Path::new(configured)).unwrap_or_else(|| configured.to_string()));
        return v;
    }
    for name in ["godot", "godot4"] {
        if let Some(p) = crate::commands::system::resolve_executable_blocking(name) {
            v.push(p);
        }
    }
    #[cfg(target_os = "macos")]
    {
        let mut dirs = vec![PathBuf::from("/Applications")];
        if let Ok(home) = std::env::var("HOME") {
            dirs.push(PathBuf::from(home).join("Applications"));
        }
        for d in dirs {
            if let Ok(rd) = std::fs::read_dir(d) {
                for e in rd.flatten() {
                    let n = e.file_name().to_string_lossy().to_lowercase();
                    if n.contains("godot") && n.ends_with(".app") {
                        v.extend(app_binary(&e.path()));
                    }
                }
            }
        }
    }
    v
}

pub fn detect(configured: &str) -> Result<GodotInfo, String> {
    let list = candidates(configured);
    if list.is_empty() {
        return Err("No se encontró Godot. Instálalo o indica la ruta en Ajustes → Godot".into());
    }
    let mut last = String::new();
    for bin in list {
        match version_of(&bin).and_then(|v| check_version(&v).map(|_| v)) {
            Ok(version) => return Ok(GodotInfo { path: bin, version }),
            Err(e) => last = e,
        }
    }
    Err(last)
}

// A bytecode export accepts reload(true) but continues running the old instructions.
fn live_web_preset(cfg: &str) -> String {
    let cfg = if has_web_preset(cfg) { cfg.to_owned() } else { with_web_preset(cfg) };
    let mut out = String::new();
    for section in cfg.split("\n[") {
        if !out.is_empty() { out.push('['); }
        let web = section.lines().any(|l| l.trim() == "name=\"Web\"");
        for line in section.lines() {
            if web && line.trim_start().starts_with("script_export_mode=") { continue; }
            out.push_str(line);
            if web && line.trim() == "name=\"Web\"" { out.push_str("\nscript_export_mode=0"); }
            out.push('\n');
        }
    }
    out
}

// Import and install the current bridge only in a disposable copy.
fn preview_copy(root_p: &Path) -> Result<tempfile::TempDir, String> {
    let workspace = tempfile::Builder::new().prefix("lemon-preview-").tempdir()
        .map_err(|e| format!("No se pudo preparar la exportación temporal: {e}"))?;
    let staging = workspace.path();
    let source = root_p.canonicalize().map_err(|e| e.to_string())?;
    if staging.canonicalize().map_err(|e| e.to_string())?.starts_with(&source) {
        return Err("La carpeta temporal no puede estar dentro del proyecto".into());
    }
    copy_project(&source, staging)?;
    native::install_bridge(staging.to_str().ok_or("Ruta temporal no válida")?)?;
    Ok(workspace)
}

/// True when an `.import` sidecar points at a file that is not on disk.
/// The editor rebuilds those before Play. A direct launch does not, so `preload()` fails
/// and the game prints "Failed to load script".
fn imports_missing(root: &Path) -> bool {
    fn walk(root: &Path, dir: &Path) -> bool {
        let Ok(rd) = std::fs::read_dir(dir) else { return false };
        for ent in rd.flatten() {
            let path = ent.path();
            let name = ent.file_name();
            let name = name.to_string_lossy();
            if name.starts_with('.') { continue }
            if path.is_dir() {
                if walk(root, &path) { return true }
            } else if let Some(text) = name.ends_with(".import").then(|| std::fs::read_to_string(&path).ok()).flatten() {
                if import_dest_missing(root, &text) { return true }
            }
        }
        false
    }
    walk(root, root)
}

fn import_dest_missing(root: &Path, text: &str) -> bool {
    for line in text.lines() {
        let line = line.trim();
        let Some(rest) = line.strip_prefix("path=") else { continue };
        let rel = rest.trim().trim_matches('"');
        let Some(rel) = rel.strip_prefix("res://") else { continue };
        if rel.starts_with(".godot/imported/") && !root.join(rel).is_file() { return true }
    }
    false
}

/// Play the project where it already lives. Copying it on every Play reimported the whole
/// game (the copy drops `.godot`) and is what made Play sit on "Importación".
pub fn prepare_play(godot: &str, root: &str) -> Result<(), String> {
    let root_p = Path::new(root);
    if !root_p.join("project.godot").is_file() {
        return Err("La carpeta no contiene project.godot".into());
    }
    native::install_bridge(root)?;
    std::fs::create_dir_all(root_p.join(".godot/lemon-live")).map_err(|e| e.to_string())?;
    // Only the missing imported files. A full copy-and-import is what froze Play on Cargando.
    if imports_missing(root_p) {
        let out = run_godot(crate::process::command(godot).args(["--headless", "--path", root, "--import"]), 120, "Importación")?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            let tail: Vec<&str> = err.lines().rev().take(6).collect();
            return Err(format!("No se pudieron importar los recursos.\n{}", tail.into_iter().rev().collect::<Vec<_>>().join("\n")));
        }
    }
    Ok(())
}

pub fn prepare_native(godot: &str, root: &str) -> Result<tempfile::TempDir, String> {
    let workspace = preview_copy(Path::new(root))?;
    let out = run_godot(crate::process::command(godot)
        .args(["--headless", "--path"]).arg(workspace.path()).arg("--import"), 300, "Importación")?;
    if !out.status.success() {
        return Err(format!("Falló la importación: {}", String::from_utf8_lossy(&out.stderr)));
    }
    std::fs::create_dir_all(workspace.path().join(".godot/lemon-live")).map_err(|e| e.to_string())?;
    Ok(workspace)
}

/// Export command args. Release template avoids debug overhead in the web preview.
fn web_export_args(staging: &Path, index: &Path) -> Vec<std::ffi::OsString> {
    vec![
        "--headless".into(),
        "--path".into(),
        staging.as_os_str().to_os_string(),
        "--export-release".into(),
        "Web".into(),
        index.as_os_str().to_os_string(),
    ]
}

/// Fixes the web canvas to the project resolution instead of letting the browser render at
/// devicePixelRatio × iframe size (2× on Retina, which dropped the game's FPS). CSS stretches
/// the fixed buffer to the iframe and `lemon_live.js` keeps the hot-reload/capture bridge.
fn web_shell_html(html: &str, size: (u32, u32), script: &str) -> String {
    let (w, h) = (size.0.max(1), size.1.max(1));
    let mut out = html
        .replacen("\"canvasResizePolicy\":2", "\"canvasResizePolicy\":0", 1)
        .replacen("\"canvasResizePolicy\": 2", "\"canvasResizePolicy\": 0", 1);
    if let Some(start) = out.find("<canvas") {
        if let Some(end) = out[start..].find('>').map(|i| start + i + 1) {
            out.replace_range(start..end, &format!(r#"<canvas id="canvas" width="{w}" height="{h}">"#));
        }
    }
    // object-fit:contain scales the fixed drawing buffer to the iframe keeping its aspect (letterbox),
    // so fullscreen / odd-sized panels fit without stretching or cropping.
    let style = "<style>html,body{width:100%;height:100%;overflow:hidden;margin:0;background:#000}#canvas{display:block;width:100%!important;height:100%!important;object-fit:contain}</style>";
    let head = format!("<script>{script}</script>{style}");
    match out.find("</head>") {
        Some(pos) => out.insert_str(pos, &head),
        None => out.insert_str(0, &head),
    }
    out
}

pub fn export_web(godot: &str, root: &str, out_dir: &Path) -> Result<(), String> {
    let root_p = Path::new(root);
    if !root_p.join("project.godot").is_file() {
        return Err("La carpeta no contiene project.godot".into());
    }
    let (pw, ph) = native::project_window_size(root);
    let canvas = (pw.max(1) as u32, ph.max(1) as u32);
    // Godot writes import sidecars and can update export_presets.cfg while exporting.
    // Export from a private mirror so simply running the game never dirties the user's repo.
    static EXPORT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = EXPORT.lock().map_err(|e| e.to_string())?;
    let workspace = preview_copy(root_p)?;
    let staging = workspace.path();
    let cfg_path = staging.join("export_presets.cfg");
    let cfg = std::fs::read_to_string(&cfg_path).unwrap_or_default();
    std::fs::write(&cfg_path, live_web_preset(&cfg)).map_err(|e| format!("No se pudo crear el preset Web: {e}"))?;
    std::fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let index_path = out_dir.join("index.html");
    let args = web_export_args(staging, &index_path);
    let out = run_godot(crate::process::command(godot).args(&args), 300, "Exportación")?;
    let stderr = String::from_utf8_lossy(&out.stderr);
    if stderr.to_lowercase().contains("export template") {
        let ver = version_of(godot).unwrap_or_default();
        return Err(format!("Faltan las plantillas de exportación de Godot {ver} (Editor → Gestionar plantillas de exportación)"));
    }
    if !out.status.success() {
        let stdout = String::from_utf8_lossy(&out.stdout);
        let lines: Vec<&str> = if stderr.trim().is_empty() { stdout.lines().collect() } else { stderr.lines().collect() };
        return Err(format!("Godot terminó con {}.\n{}", out.status, lines[lines.len().saturating_sub(20)..].join("\n")));
    }
    if !out_dir.join("index.html").is_file() {
        return Err("Godot terminó sin generar index.html".into());
    }
    let index = out_dir.join("index.html");
    let html = std::fs::read_to_string(&index).map_err(|e| e.to_string())?;
    let script = include_str!("../../resources/lemon_live.js");
    std::fs::write(index, web_shell_html(&html, canvas, script)).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
fn clone_project(source: &Path, target: &Path) -> Result<(), String> {
    let from = source.to_str().ok_or("Ruta de origen no válida")?;
    let into = target.to_str().ok_or("Ruta temporal no válida")?;
    // Copy-on-write. A byte-by-byte copy of the art is what made Web sit on Cargando.
    let status = crate::process::command("cp")
        .args(["-cR", &format!("{from}/."), into])
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() { Ok(()) } else { Err("No se pudo clonar el proyecto".into()) }
}

/// Mirrors a Godot project into Lemon's cache. `.godot` is kept so export does not reimport everything.
fn copy_project(source: &Path, target: &Path) -> Result<(), String> {
    std::fs::create_dir_all(target).map_err(|e| format!("No se pudo crear el proyecto temporal: {e}"))?;
    #[cfg(target_os = "macos")]
    if clone_project(source, target).is_ok() {
        let _ = std::fs::remove_dir_all(target.join(".git"));
        let _ = std::fs::remove_dir_all(target.join(".lemon"));
        return Ok(());
    }
    for entry in std::fs::read_dir(source).map_err(|e| format!("No se pudo leer el proyecto: {e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name();
        if matches!(name.to_str(), Some(".git" | ".lemon")) || name.to_string_lossy().ends_with("-git") && entry.path().join("HEAD").is_file() { continue; }
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        let dest = target.join(&name);
        if kind.is_dir() {
            copy_project(&entry.path(), &dest)?;
        } else if kind.is_file() {
            std::fs::copy(entry.path(), dest).map_err(|e| format!("No se pudo copiar {}: {e}", name.to_string_lossy()))?;
        }
    }
    Ok(())
}

#[test]
#[ignore = "Requires a local Godot installation and game"]
fn smoke_native_import() {
    let bin = std::env::var("LEMON_TEST_BIN").unwrap();
    let root = std::env::var("LEMON_TEST_GAME").unwrap();
    let preview = prepare_native(&bin, &root).unwrap();
    let game = preview.path();
    assert!(native::bridge_installed(game.to_str().unwrap()));
    assert!(game.join(".godot/lemon-live").is_dir());
    let out = run_godot(crate::process::command(&bin)
        .args(["--headless", "--path"]).arg(game)
        .args(["--quit-after", "5", "--log-file"]).arg(game.join("test.log"))
        .args(["--", "--lemon-port=0"]), 60, "Prueba nativa").unwrap();
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success() && !err.contains("SCRIPT ERROR") && !err.contains("Failed loading resource"), "{err}");
}

#[test]
#[ignore = "Requires a local Godot installation and game"]
fn smoke_web_export() {
    let bin = std::env::var("LEMON_TEST_BIN").unwrap();
    let root = std::env::var("LEMON_TEST_GAME").unwrap();
    let out = tempfile::tempdir().unwrap();
    assert!(detect(&bin).unwrap().version.starts_with("4.6.3.stable"));
    export_web(&bin, &root, out.path()).unwrap();
    assert!(std::fs::read_to_string(out.path().join("index.html")).unwrap().contains("window.lemonReady"));
    for suffix in ["html", "wasm", "pck", "js"] {
        assert!(out.path().join(format!("index.{suffix}")).metadata().unwrap().len() > 0);
    }
}

pub fn hash_root(root: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    root.hash(&mut h);
    format!("{:016x}", h.finish())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_import_dest_is_detected() {
        let dir = std::env::temp_dir().join(format!("lemon-import-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(".godot/imported")).unwrap();
        let text = "path=\"res://.godot/imported/hero.png-abc.ctex\"\n";
        assert!(import_dest_missing(&dir, text));
        std::fs::write(dir.join(".godot/imported/hero.png-abc.ctex"), b"x").unwrap();
        assert!(!import_dest_missing(&dir, text));
        assert!(!import_dest_missing(&dir, "path=\"res://art/hero.png\"\n"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    // usage-web-fps-AC-4
    #[test]
    fn web_shell_fixes_canvas_resolution() {
        let src = concat!(
            r#"<html><head><title>x</title></head><body>"#,
            r#"<canvas id="canvas">no</canvas>"#,
            r#"<script>const GODOT_CONFIG = {"canvasResizePolicy":2,"args":[]};</script>"#,
            "</body></html>"
        );
        let out = web_shell_html(src, (1280, 720), "window.lemonReady = 1;");
        assert!(out.contains(r#"<canvas id="canvas" width="1280" height="720">"#), "{out}");
        assert!(out.contains(r#""canvasResizePolicy":0"#));
        assert!(!out.contains(r#""canvasResizePolicy":2"#));
        assert!(out.contains("width:100%!important"));
        assert!(out.contains("height:100%!important"));
        assert!(out.contains("window.lemonReady = 1;"));
    }

    // usage-web-fps-AC-5
    #[test]
    fn web_export_args_use_release() {
        let args = web_export_args(Path::new("/tmp/p"), Path::new("/tmp/out/index.html"));
        let args: Vec<String> = args.iter().map(|a| a.to_string_lossy().into_owned()).collect();
        assert!(args.contains(&"--export-release".to_string()), "{args:?}");
        assert!(!args.contains(&"--export-debug".to_string()));
        assert_eq!(&args[args.len() - 2..], &["Web".to_string(), "/tmp/out/index.html".to_string()]);
    }

    // lemon-motor-app-AC-7
    #[test]
    fn version_parse_and_gate() {
        assert_eq!(parse_version("4.3.stable.official.77dcf97d8"), Some((4, 3)));
        assert_eq!(parse_version("4.2.2.stable"), Some((4, 2)));
        assert_eq!(parse_version("nonsense"), None);
    }

    #[test]
    fn rejects_old_version() {
        let err = check_version("4.2.2.stable").unwrap_err();
        assert!(err.contains("4.3"));
        assert!(check_version("4.3.stable.official.x").is_ok());
        assert!(check_version("5.0.dev").is_ok());
    }

    #[test]
    fn live_scripts_only_in_web_preview() {
        let cfg = "[preset.0]\nname=\"Mac\"\nscript_export_mode=1\n[preset.1]\nname=\"Web\"\nscript_export_mode=2\n";
        let result = live_web_preset(cfg);
        assert!(result.contains("name=\"Mac\"\nscript_export_mode=1"));
        assert!(result.contains("[preset.1]\nname=\"Web\"\nscript_export_mode=0"));
        assert!(!result.contains("script_export_mode=2"));
        assert!(live_web_preset("").contains("script_export_mode=0"));
    }

    #[test]
    fn preset_detection() {
        let cfg = "[preset.0]\n\nname=\"Windows Desktop\"\nplatform=\"Windows Desktop\"\n\n[preset.1]\n\nname=\"Web\"\nplatform=\"Web\"\n";
        assert!(has_web_preset(cfg));
        assert!(!has_web_preset("[preset.0]\nname=\"Windows Desktop\"\n"));
        assert!(!has_web_preset("[preset.0]\nname=\"Web2\"\n"));
    }

    #[test]
    fn adds_web_preset_with_next_index() {
        let cfg = "[preset.0]\n\nname=\"Windows Desktop\"\n\n[preset.0.options]\n\na=1\n";
        let out = with_web_preset(cfg);
        assert!(out.starts_with(cfg.trim_end()));
        assert!(out.contains("[preset.1]\n\nname=\"Web\"") && out.contains("[preset.1.options]"));
        assert!(has_web_preset(&out));
        assert!(with_web_preset("").starts_with("[preset.0]"));
    }

    #[test]
    fn hash_is_stable_hex() {
        assert_eq!(hash_root("/a/b"), hash_root("/a/b"));
        assert_ne!(hash_root("/a/b"), hash_root("/a/c"));
        assert!(hash_root("/a/b").chars().all(|c| c.is_ascii_hexdigit()));
    }
}
