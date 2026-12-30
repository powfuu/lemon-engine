use crate::godot::{self, watch::Watcher, GodotInfo};
use crate::protocol::WebRoots;
use crate::godot::native::{self, Bounds, GodotNative, Started};
use crate::terminal::{PtyEvent, PtyManager};
use tauri::{ipc::Channel, AppHandle, Manager, State, WebviewWindow};

#[tauri::command]
pub async fn godot_detect(configured: String) -> Result<GodotInfo, String> {
    tauri::async_runtime::spawn_blocking(move || godot::detect(configured.trim()))
        .await.map_err(|e| e.to_string())?
}

/// Returns the path relative to the protocol root, e.g. "web/<hash>/index.html".
#[tauri::command]
pub async fn godot_export_web(app: AppHandle, godot: String, root: String) -> Result<String, String> {
    let hash = godot::hash_root(&root);
    let out = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("web").join(&hash);
    tauri::async_runtime::spawn_blocking(move || godot::export_web(&godot, &root, &out))
        .await
        .map_err(|e| e.to_string())??;
    Ok(format!("web/{hash}/index.html"))
}

#[tauri::command]
pub fn web_root_register(roots: State<WebRoots>, root: String) -> Result<u32, String> {
    let p = allowed_web_root(&root)?;
    let mut v = roots.0.lock().unwrap();
    if let Some(i) = v.iter().position(|r| *r == p) {
        return Ok(i as u32);
    }
    v.push(p);
    Ok((v.len() - 1) as u32)
}

/// Rust does not track the open project, so require a canonical dir that is (or sits inside)
/// a Godot project / studio repo, and never the filesystem root or home dir.
fn allowed_web_root(root: &str) -> Result<std::path::PathBuf, String> {
    let p = std::path::Path::new(root).canonicalize().map_err(|e| e.to_string())?;
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).and_then(|h| std::path::PathBuf::from(h).canonicalize().ok());
    if p.parent().is_none() || home.as_ref() == Some(&p) {
        return Err("Carpeta no permitida".into());
    }
    let hidden = p.components().any(|c| {
        let c = c.as_os_str().to_string_lossy().to_lowercase();
        c == ".git" || c == ".godot" || c == ".import"
    });
    if hidden {
        return Err("Carpeta no permitida".into());
    }
    // Nearest marker must be at most 8 levels up, so a stray marker in a high ancestor can't qualify everything.
    let ok = p.ancestors().take(9).any(|a| a.join("project.godot").is_file() || a.join("lemon-studio.json").is_file());
    if ok { Ok(p) } else { Err("La carpeta no es un proyecto Godot ni un repositorio de estudio".into()) }
}

#[tauri::command]
pub fn watch_start(app: AppHandle, watcher: State<Watcher>, roots: Vec<String>) -> Result<(), String> {
    godot::watch::start(&app, &watcher, roots)
}

#[tauri::command]
pub fn godot_bridge_installed(root: String) -> bool {
    native::bridge_installed(&root)
}

/// Modifies the user's project; the UI must confirm with the user first.
#[tauri::command]
pub fn godot_install_bridge(root: String) -> Result<(), String> {
    native::install_bridge(&root)
}

#[tauri::command]
pub async fn godot_run_native(
    state: State<'_, GodotNative>,
    ptys: State<'_, PtyManager>,
    window: WebviewWindow,
    godot: String,
    root: String,
    bounds: Bounds,
    integrated: Option<bool>,
    scene: Option<String>,
    hidden: Option<bool>,
    script: Option<String>,
    on_event: Channel<PtyEvent>,
) -> Result<Started, String> {
    let ticket = {
        let mut generation = state.1.lock().unwrap();
        *generation += 1;
        *generation
    };
    let integrated = integrated.unwrap_or(false);
    let bin = godot.clone();
    let project = root.clone();
    tauri::async_runtime::spawn_blocking(move || godot::prepare_play(&bin, &project))
        .await.map_err(|e| e.to_string())??;
    #[cfg(not(windows))]
    let host = native::host_window(&window, &bounds)?;
    let generation = state.1.lock().unwrap();
    if *generation != ticket { return Err("Inicio cancelado".into()); }
    let keep = tempfile::tempdir().map_err(|e| e.to_string())?;
    native::run(&state, &ptys, &window, #[cfg(not(windows))] host, &godot, keep, bounds, integrated, Some(root), scene, hidden.unwrap_or(false), script, on_event)
}

#[tauri::command]
pub fn godot_set_bounds(state: State<GodotNative>, window: WebviewWindow, bounds: Bounds) -> Result<(), String> {
    native::set_bounds(&state, &window, bounds)
}

const GAME_WINDOW: &str = "lemon-game";

/// Web export on its own window, so it can sit on another screen. Hot reload evals into this webview.
#[tauri::command]
pub fn game_window_open(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = url.parse::<tauri::Url>().map_err(|e| e.to_string())?;
    if let Some(w) = app.get_webview_window(GAME_WINDOW) {
        let js = format!("window.location.replace({})", serde_json::to_string(&url).unwrap_or_default());
        w.eval(js).map_err(|e| e.to_string())?;
        let _ = w.unminimize();
        let _ = w.set_focus();
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, GAME_WINDOW, tauri::WebviewUrl::External(parsed))
        .title("Lemon Studio · Juego")
        .inner_size(1280.0, 720.0)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn game_window_eval(app: AppHandle, script: String) -> Result<(), String> {
    app.get_webview_window(GAME_WINDOW)
        .ok_or_else(|| "La ventana del juego no está abierta".to_string())?
        .eval(script)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn game_window_close(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(GAME_WINDOW) {
        w.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn godot_input(state: State<GodotNative>, event: serde_json::Value) -> Result<(), String> {
    native::send_input(&state, &event)
}

/// Viewport commands for the bridge: {cmd: "pause"|"step"|"screenshot", ...}.
#[tauri::command]
pub fn godot_command(state: State<GodotNative>, command: serde_json::Value) -> Result<(), String> {
    match command.get("cmd").and_then(|c| c.as_str()) {
        Some("pause" | "step" | "screenshot" | "reload_scene") => native::send(&state, &command),
        _ => Err("Comando desconocido".into()),
    }
}

#[tauri::command]
pub fn godot_patch(state: State<GodotNative>, id: u32, patch: String) -> Result<(), String> {
    native::patch(&state, id, patch)
}

#[tauri::command]
pub fn godot_stop(state: State<GodotNative>, ptys: State<PtyManager>) {
    *state.1.lock().unwrap() += 1;
    native::stop(&state, &ptys);
}

#[cfg(test)]
mod web_root_tests {
    use super::allowed_web_root;

    // lemon-motor-app-AC-8
    #[test]
    fn web_root_restricted() {
        assert!(allowed_web_root("/").is_err());
        let d = std::env::temp_dir().canonicalize().unwrap().join(format!("lemon-wr-{}", std::process::id()));
        std::fs::create_dir_all(d.join("sub")).unwrap();
        assert!(allowed_web_root(d.to_str().unwrap()).is_err());
        std::fs::write(d.join("project.godot"), "").unwrap();
        assert!(allowed_web_root(d.to_str().unwrap()).is_ok());
        assert!(allowed_web_root(d.join("sub").to_str().unwrap()).is_ok());
        std::fs::create_dir_all(d.join(".git/objects")).unwrap();
        std::fs::create_dir_all(d.join(".GODOT/x")).unwrap();
        assert!(allowed_web_root(d.join(".git").to_str().unwrap()).is_err());
        assert!(allowed_web_root(d.join(".git/objects").to_str().unwrap()).is_err());
        assert!(allowed_web_root(d.join(".GODOT/x").to_str().unwrap()).is_err());
        let deep = d.join("a/b/c/d/e/f/g/h/i");
        std::fs::create_dir_all(&deep).unwrap();
        assert!(allowed_web_root(deep.to_str().unwrap()).is_err());
        assert!(allowed_web_root(d.join("a/b/c/d/e/f/g/h").to_str().unwrap()).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }
}


/// Captures the running game and puts the image on the clipboard (no file is kept).
#[tauri::command]
pub async fn godot_screenshot_clipboard(state: State<'_, GodotNative>) -> Result<(), String> {
    let path = std::env::temp_dir().join(format!("lemon-captura-{}.png", std::process::id()));
    let _ = std::fs::remove_file(&path);
    native::send(&state, &serde_json::json!({ "cmd": "screenshot", "tmp": path.to_string_lossy() }))?;
    tauri::async_runtime::spawn_blocking(move || {
        // The game saves it after the next drawn frame.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(4);
        while std::fs::metadata(&path).map(|m| m.len() == 0).unwrap_or(true) {
            if std::time::Instant::now() > deadline {
                return Err("El juego no respondió a la captura".to_string());
            }
            std::thread::sleep(std::time::Duration::from_millis(60));
        }
        std::thread::sleep(std::time::Duration::from_millis(120)); // let the write finish
        let r = copy_image(&path);
        let _ = std::fs::remove_file(&path);
        r
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Asks the running game for a snapshot of its state (scene, variables, positions, UI) so the
/// next start restores it. Waits until the bridge has written it, at most 1.5 s. False when no
/// game is running or it did not answer (then the restart simply starts fresh). Returns the
/// saved scene, so the restart can open straight into it.
#[tauri::command]
pub async fn godot_save_state(state: State<'_, GodotNative>) -> Result<Option<String>, String> {
    let Some(dir) = native::project_dir(&state) else { return Ok(None) };
    let file = dir.join(".godot").join("lemon-state.json");
    let _ = std::fs::remove_file(&file);
    native::send(&state, &serde_json::json!({ "cmd": "save_state" }))?;
    tauri::async_runtime::spawn_blocking(move || {
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(1500);
        while !file.is_file() {
            if std::time::Instant::now() > deadline {
                return Ok(None);
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        // var_to_str text: …"scene": "res://scenes/Vigilia.tscn"…
        let text = std::fs::read_to_string(&file).unwrap_or_default();
        Ok(text.split("\"scene\": \"").nth(1).and_then(|r| r.split('"').next()).map(String::from))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The game's current frame as a PNG data URL (for a blurred stand-in while a panel floats over it).
#[tauri::command]
pub async fn godot_frame(state: State<'_, GodotNative>, width: Option<u32>) -> Result<String, String> {
    use base64::Engine;
    let path = std::env::temp_dir().join(format!("lemon-frame-{}.png", std::process::id()));
    let _ = std::fs::remove_file(&path);
    // "thumb": the bridge saves a 320 px JPEG in a few ms (older bridges ignore it and send a PNG).
    native::send(&state, &serde_json::json!({ "cmd": "screenshot", "tmp": path.to_string_lossy(), "thumb": width.unwrap_or(320).clamp(64, 1920) }))?;
    tauri::async_runtime::spawn_blocking(move || {
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(1500);
        while std::fs::metadata(&path).map(|m| m.len() == 0).unwrap_or(true) {
            if std::time::Instant::now() > deadline {
                return Err("El juego no respondió a la captura".to_string());
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        // The bridge writes to a temp name and renames, so the file is complete once it exists.
        let bytes = std::fs::read(&path).map_err(|e| e.to_string());
        let _ = std::fs::remove_file(&path);
        let bytes = bytes?;
        let mime = if bytes.starts_with(&[0xFF, 0xD8]) { "image/jpeg" } else { "image/png" };
        Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(super) fn copy_image(path: &std::path::Path) -> Result<(), String> {
    let p = path.to_string_lossy().replace('"', "");
    #[cfg(target_os = "macos")]
    let out = crate::process::command("osascript").args(["-e", &format!("set the clipboard to (read (POSIX file \"{p}\") as «class PNGf»)")]).output();
    #[cfg(windows)]
    let out = crate::process::command("powershell").args(["-NoProfile", "-STA", "-Command", &format!("Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $i=[System.Drawing.Image]::FromFile('{}'); [System.Windows.Forms.Clipboard]::SetImage($i); $i.Dispose()", p.replace('\'', "''"))]).output();
    #[cfg(not(any(target_os = "macos", windows)))]
    let out: std::io::Result<std::process::Output> = Err(std::io::Error::other("no soportado"));
    match out {
        Ok(o) if o.status.success() => Ok(()),
        Ok(o) => Err(String::from_utf8_lossy(&o.stderr).trim().to_string()),
        Err(e) => Err(e.to_string()),
    }
}
