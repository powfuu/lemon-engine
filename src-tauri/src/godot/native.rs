//! Native Godot run: bridge install, spawn and window bounds sync (spike).
use crate::terminal::PtyManager;
#[cfg(not(windows))]
use crate::terminal::SpawnOptions;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use tauri::ipc::Channel;
use tauri::WebviewWindow;

use crate::terminal::PtyEvent;

pub const BRIDGE_GD: &str = include_str!("../../resources/lemon_bridge.gd");
const AUTOLOAD_LINE: &str = "LemonBridge=\"*res://addons/lemon_bridge/lemon_bridge.gd\"";

/// Returns the project.godot text with the LemonBridge autoload added, or None if already present.
pub fn with_autoload(text: &str) -> Option<String> {
    if text.lines().any(|l| l.trim_start().starts_with("LemonBridge=")) {
        return None;
    }
    let mut lines: Vec<&str> = text.lines().collect();
    if let Some(i) = lines.iter().position(|l| l.trim() == "[autoload]") {
        // Insert after the last non-blank line of the section.
        let mut end = lines.len();
        for (j, l) in lines.iter().enumerate().skip(i + 1) {
            if l.trim_start().starts_with('[') {
                end = j;
                break;
            }
        }
        while end > i + 1 && lines[end - 1].trim().is_empty() {
            end -= 1;
        }
        lines.insert(end, AUTOLOAD_LINE);
        Some(lines.join("\n") + "\n")
    } else {
        let mut out = text.to_string();
        if !out.is_empty() && !out.ends_with('\n') {
            out.push('\n');
        }
        out.push_str(&format!("\n[autoload]\n\n{AUTOLOAD_LINE}\n"));
        Some(out)
    }
}

pub fn bridge_installed(root: &str) -> bool {
    let r = Path::new(root);
    std::fs::read_to_string(r.join("addons/lemon_bridge/lemon_bridge.gd")).is_ok()
        && std::fs::read_to_string(r.join("project.godot"))
            .map(|t| with_autoload(&t).is_none())
            .unwrap_or(false)
}

/// Writes the addon and registers the autoload. Callers must have asked the user first.
pub fn install_bridge(root: &str) -> Result<(), String> {
    let r = Path::new(root);
    let proj = r.join("project.godot");
    let text = std::fs::read_to_string(&proj).map_err(|_| "La carpeta no contiene project.godot".to_string())?;
    let dir = r.join("addons/lemon_bridge");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let gd = dir.join("lemon_bridge.gd");
    if std::fs::read_to_string(&gd).ok().as_deref() != Some(BRIDGE_GD) {
        std::fs::write(&gd, BRIDGE_GD).map_err(|e| e.to_string())?;
    }
    if let Some(new) = with_autoload(&text) {
        std::fs::write(&proj, new).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Bounds in CSS px relative to the webview.
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub visible: bool,
    pub top: bool,
    /// Popovers drawn over the game (CSS px, relative to the game rect). Windows cuts them out
    /// of the game window so the game stays visible around them instead of hiding.
    #[serde(default)]
    pub holes: Vec<Hole>,
    /// The webview's own CSS-px → physical-px ratio (window.devicePixelRatio). Used instead of the
    /// OS scale factor on Windows, where fractional DPI / multi-monitor make them diverge and the
    /// game window drifts off its container.
    #[serde(default)]
    pub dpr: f64,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
pub struct Hole {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    pub id: u32,
    pub pid: Option<u32>,
}

struct Native {
    #[cfg(not(windows))]
    pty_id: u32,
    #[cfg(windows)]
    child: std::sync::Arc<Mutex<std::process::Child>>,
    #[cfg_attr(not(windows), allow(dead_code))]
    pid: Option<u32>,
    port: u16,
    workspace: tempfile::TempDir,
    session: u32,
    #[cfg(windows)]
    hwnd: Option<isize>,
    /// Folder Godot actually runs. The temp dir stays empty so dropping it does not delete the game.
    project: std::path::PathBuf,
    /// macOS "Integrado": game drawn inside the webview.
    #[cfg(target_os = "macos")]
    embed: Option<super::embed_macos::Host>,
}

#[derive(Default)]
pub struct GodotNative(Mutex<Option<Native>>, pub Mutex<u64>);

fn game_dir(game: &Native) -> &Path {
    game.project.as_path()
}

#[cfg(windows)]
fn stop_windows_child(n: &Native) {
    {
        let mut child = n.child.lock().unwrap();
        let _ = child.kill();
    }
    let start = std::time::Instant::now();
    loop {
        let done = match n.child.lock().unwrap().try_wait() {
            Ok(Some(_)) | Err(_) => true,
            Ok(None) => false,
        };
        if done || start.elapsed() > std::time::Duration::from_millis(700) { break; }
        std::thread::sleep(std::time::Duration::from_millis(40));
    }
    let still = n.child.lock().unwrap().try_wait().ok().flatten().is_none();
    if still {
        if let Some(pid) = n.pid {
            let _ = crate::process::command("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).output();
        }
    }
}

pub fn patch(state: &GodotNative, id: u32, patch: String) -> Result<(), String> {
    use std::io::Write;
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let guard = state.0.lock().unwrap();
    let game = guard.as_ref().filter(|n| n.session == id).ok_or("Sesión finalizada")?;
    let dir = game_dir(game).join(".godot/lemon-live");
    let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let mut tmp = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
    tmp.write_all(patch.as_bytes()).map_err(|e| e.to_string())?;
    tmp.persist(dir.join(format!("{n:020}.json"))).map_err(|e| e.to_string())?;
    Ok(())
}

/// Same pixels the Godot editor's Game view uses in Fixed Size: the window override, else the
/// project viewport. Godot's own default is 1152×648 when the project does not say.
pub fn project_window_size(project_dir: &str) -> (i32, i32) {
    let text = std::fs::read_to_string(std::path::Path::new(project_dir).join("project.godot")).unwrap_or_default();
    project_window_size_from(&text)
}

pub fn project_window_size_from(text: &str) -> (i32, i32) {
    let num = |key: &str| -> i32 {
        for line in text.lines() {
            let line = line.trim();
            let Some(rest) = line.strip_prefix(key) else { continue };
            let rest = rest.trim_start();
            if !rest.starts_with('=') { continue }
            let val = rest[1..].split(['#', ';']).next().unwrap_or("").trim();
            if let Ok(v) = val.parse::<i32>() { return v }
            if let Ok(v) = val.parse::<f64>() { return v.round() as i32 }
        }
        0
    };
    let ow = num("window/size/window_width_override");
    let oh = num("window/size/window_height_override");
    if ow > 0 && oh > 0 { return (ow, oh) }
    let vw = num("window/size/viewport_width");
    let vh = num("window/size/viewport_height");
    (if vw > 0 { vw } else { 1152 }, if vh > 0 { vh } else { 648 })
}

/// (x, y, w, h) in physical pixels, screen-absolute (macOS; Windows computes it at launch/placement).
#[cfg_attr(windows, allow(dead_code))]
fn rect(win: &WebviewWindow, b: &Bounds, screen: bool) -> Result<(i32, i32, i32, i32), String> {
    let s = win.scale_factor().map_err(|e| e.to_string())?;
    let (ox, oy) = if screen {
        let p = win.inner_position().map_err(|e| e.to_string())?;
        (p.x as f64, p.y as f64)
    } else {
        (0.0, 0.0)
    };
    Ok((
        (ox + b.x * s).round() as i32,
        (oy + b.y * s).round() as i32,
        (b.width * s).round().max(1.0) as i32,
        (b.height * s).round().max(1.0) as i32,
    ))
}

/// What run() needs to know about the studio window. Reading it waits for the main thread, so it is
/// done BEFORE taking the GodotNative locks: godot_stop takes them on the main thread, and holding
/// them here while waiting for it froze the whole app.
#[cfg(not(windows))]
pub struct HostWindow {
    pos: (i32, i32),
    #[cfg(target_os = "macos")]
    scale: f64,
    /// NSWindow number (`--wid`).
    #[cfg(target_os = "macos")]
    id: isize,
}

#[cfg(not(windows))]
pub fn host_window(win: &WebviewWindow, b: &Bounds) -> Result<HostWindow, String> {
    let (x, y, _, _) = rect(win, b, true)?;
    #[cfg(target_os = "macos")]
    let id = {
        let (tx, rx) = std::sync::mpsc::channel();
        let w = win.clone();
        win.run_on_main_thread(move || {
            let id = w.ns_window().map(|p| -> isize {
                unsafe { objc2::msg_send![p as *mut objc2::runtime::AnyObject, windowNumber] }
            });
            let _ = tx.send(id);
        }).map_err(|e| e.to_string())?;
        rx.recv().map_err(|e| e.to_string())?.map_err(|e| e.to_string())?
    };
    Ok(HostWindow {
        pos: (x, y),
        #[cfg(target_os = "macos")]
        scale: win.scale_factor().map_err(|e| e.to_string())?,
        #[cfg(target_os = "macos")]
        id,
    })
}

pub fn stop(state: &GodotNative, _ptys: &PtyManager) {
    if let Some(n) = state.0.lock().unwrap().take() {
        #[cfg(target_os = "macos")]
        {
            if let Some(h) = &n.embed { h.stop() }
            // `open` detached the game from us, so there is no child to kill via the pty — kill it by
            // its unique --lemon-port marker (this also catches the `open -W` that is waiting on it).
            let _ = std::process::Command::new("/usr/bin/pkill")
                .args(["-f", &format!("lemon-port={}", n.port)])
                .status();
            let _ = _ptys.kill(n.pty_id);
        }
        #[cfg(all(not(windows), not(target_os = "macos")))]
        let _ = _ptys.kill(n.pty_id);
        #[cfg(windows)]
        stop_windows_child(&n);
    }
}

pub fn run(
    state: &GodotNative,
    ptys: &PtyManager,
    win: &WebviewWindow,
    #[cfg(not(windows))] host: HostWindow,
    godot: &str,
    workspace: tempfile::TempDir,
    #[cfg_attr(not(windows), allow(unused_variables))] b: Bounds,
    #[allow(unused_variables)] integrated: bool,
    project: Option<String>,
    start_scene: Option<String>,
    #[allow(unused_variables)] start_hidden: bool,
    script: Option<String>,
    ch: Channel<PtyEvent>,
) -> Result<Started, String> {
    let root_owned = match project {
        Some(path) => path,
        None => workspace.path().to_str().ok_or("Ruta temporal no válida")?.to_string(),
    };
    let root = root_owned.as_str();
    stop(state, ptys);
    // Clean (re)launch: close every Godot first — ours and any the agent is running — so no lingering
    // instance races LaunchServices registration (the _RegisterApplication abort). Then wait until
    // they are gone. Requested explicitly: always start/restart the game from a clean slate.
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("/usr/bin/pkill").args(["-x", "Godot"]).status();
        for _ in 0..80 {
            let alive = std::process::Command::new("/usr/bin/pgrep")
                .args(["-x", "Godot"]).output()
                .map(|o| !o.stdout.is_empty()).unwrap_or(false);
            if !alive { break; }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        std::thread::sleep(std::time::Duration::from_millis(120));
    }
    let port = std::net::UdpSocket::bind("127.0.0.1:0")
        .and_then(|s| s.local_addr())
        .map_err(|e| e.to_string())?
        .port();
    // Windows: open the game window exactly over the panel (screen position and size, as
    // set_bounds computes them). Passing panel-relative coordinates made Godot flash its boot
    // frame at the top-left of the monitor, at project size, over the editor. Godot clamps
    // off-screen positions, so starting hidden off-screen is not an option.
    #[cfg(windows)]
    let (x, y, panel_w, panel_h) = {
        let s = win.scale_factor().map_err(|e| e.to_string())?;
        let o = win.inner_position().map_err(|e| e.to_string())?;
        (
            o.x + (b.x * s).round() as i32,
            o.y + (b.y * s).round() as i32,
            (b.width * s).round().max(1.0) as i32,
            (b.height * s).round().max(1.0) as i32,
        )
    };
    #[cfg(not(windows))]
    let (x, y) = host.pos;
    // Editor Fixed Size: draw at the project resolution, then show it scaled. A forced 4K buffer
    // is what made rain and particles drop frames here and not in Godot.
    #[cfg(not(windows))]
    let (w, h) = project_window_size(root);
    // Windows resizes the window to the panel right after anyway: start at that size.
    #[cfg(windows)]
    let (w, h) = (panel_w, panel_h);
    #[cfg(target_os = "macos")]
    let embed = if integrated { Some(super::embed_macos::Host::start(win, host.scale)?) } else { None };
    #[allow(unused_mut)]
    let mut args: Vec<String> = vec!["--path".into(), root.into(), "--windowed".into()];
    #[cfg(target_os = "macos")]
    if let Some((_, p)) = &embed {
        args.extend(["--embedded".into(), "--remote-debug".into(), format!("tcp://127.0.0.1:{p}")]);
        // Godot 4.8 refuses --embedded without these two; 4.6 accepts and ignores them.
        args.extend(["--wid".into(), host.id.to_string(), "--editor-pid".into(), std::process::id().to_string()]);
    }
    let mut user = vec![format!("--lemon-port={port}")];
    if !integrated {
        user.push("--lemon-detached".into());
    }
    args.extend([
        "--position".into(), format!("{x},{y}"),
        "--resolution".into(), format!("{w}x{h}"),
        // A connected debugger otherwise pauses the game on every script error until we answer.
        // The log showed `gust` / `advance` on Nil every frame; the editor does not stop for those.
        "--ignore-error-breaks".into(),
    ]);
    // Tests tab: run a script (extends SceneTree) as the main loop, embedded like the game.
    let script = script.filter(|s| s.starts_with("res://") && !s.contains("..") && s.ends_with(".gd"));
    if let Some(s) = &script {
        args.extend(["--script".into(), s.clone()]);
    }
    // Hot reload restart: open straight into the scene the player was in (no intro/menu first).
    if let Some(scene) = start_scene.filter(|_| script.is_none()).filter(|s| s.starts_with("res://") && !s.contains("..") && (s.ends_with(".tscn") || s.ends_with(".scn"))) {
        args.push(scene);
    }
    args.push("--".into());
    args.extend(user);
    // macOS: launch through LaunchServices (`open -n`) instead of exec'ing the binary, so a second
    // Godot instance (e.g. one the agent is running) never makes ours abort in _RegisterApplication.
    #[cfg(target_os = "macos")]
    let (id, pid) = spawn_macos(ptys, godot, root, &args, port, ch)?;
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let (id, pid) = ptys.spawn(SpawnOptions {
        program: godot.to_string(),
        args,
        cwd: Some(root.to_string()),
        env: Default::default(),
        cols: 120,
        rows: 40,
    }, ch).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    let (id, pid, child) = spawn_windows(godot, root, &args, ch)?;
    // Never let the game take the focus away from what the user is doing; a hot-reload restart
    // (`start_hidden`) not even from the studio, so typing in the chat is not cut. Windows-only:
    // guard_windows and the focus guard are Win32; on macOS the game is launched detached (no pid)
    // and does not steal focus.
    #[cfg(windows)]
    if let Some(p) = pid {
        super::guard_windows::STUDIO_GAME.store(p, std::sync::atomic::Ordering::SeqCst);
        crate::godot_proxy::focus::guard_launch(p, start_hidden);
    }
    // Hot reload restart: Windows shows the new game window (boot screen, intro…) the moment
    // Godot creates it, before the studio can place it. Keep it hidden from the first instant
    // until the studio asks to show it (when the game reports it is restored).
    #[cfg(windows)]
    {
        KEEP_HIDDEN.store(start_hidden, std::sync::atomic::Ordering::SeqCst);
        if let (true, Some(p)) = (start_hidden, pid) {
            std::thread::spawn(move || {
                let started = std::time::Instant::now();
                while KEEP_HIDDEN.load(std::sync::atomic::Ordering::SeqCst) && started.elapsed() < std::time::Duration::from_secs(20) {
                    super::embed_windows::hide_visible_of(p);
                    std::thread::sleep(std::time::Duration::from_millis(5));
                }
            });
        }
    }
    *state.0.lock().unwrap() = Some(Native {
        #[cfg(not(windows))]
        pty_id: id,
        #[cfg(windows)]
        child,
        pid,
        port,
        workspace,
        session: id,
        #[cfg(windows)]
        hwnd: None,
        project: std::path::PathBuf::from(&root_owned),
        #[cfg(target_os = "macos")]
        embed: embed.map(|(h, _)| h),
    });
    Ok(Started { id, pid })
}

/// App-wide kill-on-close job. Its handle is never closed, so Windows closes it when Lemon Studio
/// exits for any reason (normal close, crash, End task) and kills every game process in it.
#[cfg(windows)]
fn tie_to_app(child: &std::process::Child) {
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::JobObjects::*;
    static JOB: OnceLock<Option<isize>> = OnceLock::new();
    let job = JOB.get_or_init(|| unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null()).ok()?;
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        ).ok()?;
        Some(job.0 as isize)
    });
    if let Some(job) = job {
        let _ = unsafe { AssignProcessToJobObject(HANDLE(*job as *mut core::ffi::c_void), HANDLE(child.as_raw_handle() as *mut core::ffi::c_void)) };
    }
}

/// macOS: run Godot via LaunchServices (`open -n`). Exec'ing the app's binary directly aborts in
/// `_RegisterApplication` (Abort trap 6) when another Godot is already registered — e.g. one the
/// agent is running — because LaunchServices serializes instance registration and raw exec does not.
/// `open -W` stays alive until the game exits (so the pty's Exit event still fires); the game's own
/// stdout/stderr go to a FIFO we drain into the console, and it is killed by its unique port marker
/// (`open` detaches it from us, so there is no child handle to kill).
#[cfg(target_os = "macos")]
fn spawn_macos(
    ptys: &PtyManager,
    godot: &str,
    root: &str,
    args: &[String],
    port: u16,
    channel: Channel<PtyEvent>,
) -> Result<(u32, Option<u32>), String> {
    use std::io::BufRead;
    let app = Path::new(godot)
        .ancestors()
        .find(|p| p.extension().and_then(|e| e.to_str()) == Some("app"))
        .map(|p| p.to_string_lossy().into_owned())
        .ok_or("No se encontró el bundle .app de Godot")?;
    let fifo = std::env::temp_dir().join(format!("lemon-godot-{port}.log"));
    let fifo_s = fifo.to_string_lossy().into_owned();
    let _ = std::fs::remove_file(&fifo);
    let _ = std::process::Command::new("/usr/bin/mkfifo").arg(&fifo_s).status();
    // Drain the game's output (FIFO) into the console. open blocks until a reader opens the FIFO.
    {
        let (channel, fifo) = (channel.clone(), fifo.clone());
        std::thread::spawn(move || {
            if let Ok(f) = std::fs::File::open(&fifo) {
                for line in std::io::BufReader::new(f).split(b'\n').map_while(Result::ok) {
                    if channel.send(PtyEvent::Output(String::from_utf8_lossy(&line).into_owned())).is_err() { break; }
                }
            }
            let _ = std::fs::remove_file(&fifo);
        });
    }
    let mut open_args = vec![
        "-n".into(), "-W".into(),
        "--stdout".into(), fifo_s.clone(), "--stderr".into(), fifo_s,
        "-a".into(), app, "--args".into(),
    ];
    open_args.extend(args.iter().cloned());
    // The pty runs `open -W`, so its Exit event fires when the game exits.
    let (id, _open_pid) = ptys.spawn(SpawnOptions {
        program: "/usr/bin/open".into(),
        args: open_args,
        cwd: Some(root.to_string()),
        env: Default::default(),
        cols: 120,
        rows: 40,
    }, channel).map_err(|e| e.to_string())?;
    // No child handle (open detached the game); it is killed by its --lemon-port marker in stop().
    Ok((id, None))
}

#[cfg(windows)]
fn spawn_windows(
    godot: &str,
    root: &str,
    args: &[String],
    channel: Channel<PtyEvent>,
) -> Result<(u32, Option<u32>, std::sync::Arc<Mutex<std::process::Child>>), String> {
    use std::io::{BufRead, BufReader};
    use std::process::Stdio;
    use std::sync::Arc;
    // The console wrapper starts another process. Use the GUI executable so its PID owns the HWND.
    let path = Path::new(godot);
    let gui = path.file_stem().and_then(|s| s.to_str())
        .and_then(|s| s.strip_suffix("_console"))
        .map(|s| path.with_file_name(format!("{s}.exe")))
        .filter(|p| p.is_file());
    let mut child = crate::process::command(gui.as_deref().unwrap_or(path))
        .args(args).current_dir(root).stdin(Stdio::null())
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()
        .map_err(|e| format!("No se pudo iniciar Godot: {e}"))?;
    tie_to_app(&child);
    let pid = child.id();
    let streams: Vec<Box<dyn std::io::Read + Send>> = vec![
        Box::new(child.stdout.take().unwrap()),
        Box::new(child.stderr.take().unwrap()),
    ];
    let readers: Vec<_> = streams.into_iter().map(|stream| {
        let channel = channel.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stream).split(b'\n').map_while(Result::ok) {
                let _ = channel.send(PtyEvent::Output(String::from_utf8_lossy(&line).into_owned()));
            }
        })
    }).collect();
    let child = Arc::new(Mutex::new(child));
    let monitor = child.clone();
    std::thread::spawn(move || {
        let code = loop {
            let status = monitor.lock().unwrap().try_wait();
            match status {
                Ok(Some(status)) => break status.code().map(|c| c as u32),
                Err(_) => break None,
                Ok(None) => std::thread::sleep(std::time::Duration::from_millis(100)),
            }
        };
        for reader in readers { let _ = reader.join(); }
        let _ = channel.send(PtyEvent::Exit { code });
    });
    Ok((pid, Some(pid), child))
}

/// Forwards one input event (from the editor's viewport overlay) to the game over the bridge.
/// macOS only: there the game window never takes focus, so Stage Manager keeps Lemon Studio in front.
#[cfg_attr(windows, allow(dead_code))]
pub fn send_input(state: &GodotNative, ev: &serde_json::Value) -> Result<(), String> {
    send(state, &serde_json::json!({ "input": ev }))
}

/// Sends one JSON message to the running game's bridge (no-op when nothing runs).
/// Windows: the starting game window stays hidden while this is set (see run()).
#[cfg(windows)]
static KEEP_HIDDEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Folder of the running game's project, if one is running.
pub fn project_dir(state: &GodotNative) -> Option<std::path::PathBuf> {
    state.0.lock().unwrap().as_ref().map(|n| game_dir(n).to_path_buf())
}

pub fn send(state: &GodotNative, msg: &serde_json::Value) -> Result<(), String> {
    let Some(port) = state.0.lock().unwrap().as_ref().map(|n| n.port) else { return Ok(()) };
    std::net::UdpSocket::bind("127.0.0.1:0")
        .and_then(|s| s.send_to(msg.to_string().as_bytes(), ("127.0.0.1", port)))
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn set_bounds(state: &GodotNative, win: &WebviewWindow, b: Bounds) -> Result<(), String> {
    let mut g = state.0.lock().unwrap();
    let Some(n) = g.as_mut() else { return Ok(()) };
    #[cfg(windows)]
    {
        // CSS pixels in the webview, turned into screen pixels. The game is an owned
        // popup over that rectangle: parenting it under the window paints it behind WebView2.
        // Prefer the webview's own devicePixelRatio (what getBoundingClientRect uses); the OS scale
        // factor can disagree on fractional / multi-monitor DPI and push the game off its box.
        let scale = if b.dpr > 0.1 { b.dpr } else { win.scale_factor().unwrap_or(1.0) };
        let origin = win.inner_position().map_err(|e| e.to_string())?;
        let x = origin.x + (b.x * scale).round() as i32;
        let y = origin.y + (b.y * scale).round() as i32;
        let w = (b.width * scale).round().max(1.0) as i32;
        let h = (b.height * scale).round().max(1.0) as i32;
        let owner = win.hwnd().map_err(|e| e.to_string())?.0 as isize;
        let holes: Vec<(i32, i32, i32, i32)> = b.holes.iter().map(|o| (
            (o.x * scale).round() as i32,
            (o.y * scale).round() as i32,
            (o.w * scale).round() as i32,
            (o.h * scale).round() as i32,
        )).collect();
        if b.visible {
            KEEP_HIDDEN.store(false, std::sync::atomic::Ordering::SeqCst);
        }
        let _ = super::embed_windows::place(&mut n.hwnd, n.pid, owner, (x, y, w, h), b.visible, &holes)?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        // Release the lock before touching the game: place() writes to the game socket (up to 500 ms
        // if it is dying) and dispatches to the webview's main thread. Holding `state.0` across that
        // made a replay deadlock — stop()/run() block on the same lock while the UI thread waits for
        // the dispatched work — and froze the whole app. The embed Host shares its state via Arc, so
        // a clone places the same game.
        let embed = n.embed.clone();
        let port = n.port;
        drop(g);
        if let Some(h) = embed {
            let s = win.scale_factor().map_err(|e| e.to_string())?;
            h.place((b.x, b.y, b.width, b.height), b.visible, s);
            return Ok(());
        }
        // ponytail: HiDPI unverified (Godot position units on Retina) | upgrade: check in spike run
        let (x, y, w, h) = rect(win, &b, true)?;
        let msg = serde_json::json!({"x": x, "y": y, "w": w, "h": h, "visible": b.visible, "top": b.top});
        std::net::UdpSocket::bind("127.0.0.1:0")
            .and_then(|s| s.send_to(msg.to_string().as_bytes(), ("127.0.0.1", port)))
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}



#[cfg(test)]
mod tests {
    use super::*;

    // lemon-motor-app-AC-7 lemon-motor-app-AC-11
    #[test]
    fn adds_section_when_missing() {
        let out = with_autoload("config_version=5\n").unwrap();
        assert!(out.contains("[autoload]\n\nLemonBridge="));
        assert!(out.starts_with("config_version=5\n"));
    }

    #[test]
    fn project_window_matches_the_editor_fixed_size() {
        let over = "window/size/viewport_width=1920\nwindow/size/viewport_height=1080\nwindow/size/window_width_override=1280\nwindow/size/window_height_override=720\n";
        assert_eq!(project_window_size_from(over), (1280, 720));
        assert_eq!(project_window_size_from("window/size/viewport_width=640\nwindow/size/viewport_height=360\n"), (640, 360));
        assert_eq!(project_window_size_from("window/size/viewport_width=1920 # design\nwindow/size/viewport_height=1080\n"), (1920, 1080));
        assert_eq!(project_window_size_from(""), (1152, 648));
    }

    #[test]
    fn adds_entry_to_existing_section() {
        let src = "a=1\n\n[autoload]\n\nGlobals=\"*res://g.gd\"\n\n[display]\nx=2\n";
        let out = with_autoload(src).unwrap();
        let al = out.find("[autoload]").unwrap();
        let disp = out.find("[display]").unwrap();
        let entry = out.find("LemonBridge=").unwrap();
        assert!(al < entry && entry < disp);
        assert!(out.contains("Globals=\"*res://g.gd\"\n"));
        assert!(out.contains("[display]\nx=2\n"));
    }

    #[test]
    fn noop_when_present() {
        let src = format!("[autoload]\n{AUTOLOAD_LINE}\n");
        assert!(with_autoload(&src).is_none());
    }

    #[test]
    fn idempotent() {
        let once = with_autoload("[autoload]\n").unwrap();
        assert!(with_autoload(&once).is_none());
    }
}
