//! Native Godot run: bridge install, spawn and window bounds sync (spike).
use crate::terminal::{PtyManager, SpawnOptions};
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
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub visible: bool,
    pub top: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    pub id: u32,
    pub pid: Option<u32>,
}

struct Native {
    pty_id: u32,
    #[cfg_attr(not(windows), allow(dead_code))]
    pid: Option<u32>,
    port: u16,
    #[cfg(windows)]
    hwnd: Option<isize>,
    /// macOS "Integrado": game drawn inside the webview.
    #[cfg(target_os = "macos")]
    embed: Option<super::embed_macos::Host>,
}

#[derive(Default)]
pub struct GodotNative(Mutex<Option<Native>>);

/// (x, y, w, h) in physical pixels. Screen-absolute on macOS, client-relative on Windows.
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

pub fn stop(state: &GodotNative, ptys: &PtyManager) {
    if let Some(n) = state.0.lock().unwrap().take() {
        #[cfg(target_os = "macos")]
        if let Some(h) = &n.embed { h.stop() }
        let _ = ptys.kill(n.pty_id);
    }
}

pub fn run(
    state: &GodotNative,
    ptys: &PtyManager,
    win: &WebviewWindow,
    godot: &str,
    root: &str,
    b: Bounds,
    #[allow(unused_variables)] integrated: bool,
    ch: Channel<PtyEvent>,
) -> Result<Started, String> {
    stop(state, ptys);
    let port = std::net::UdpSocket::bind("127.0.0.1:0")
        .and_then(|s| s.local_addr())
        .map_err(|e| e.to_string())?
        .port();
    let (x, y, w, h) = rect(win, &b, true)?;
    // Windows: both native modes are reparented into Lemon Engine (embed_windows), so nothing extra.
    #[cfg(target_os = "macos")]
    let embed = if integrated { Some(super::embed_macos::Host::start(win)?) } else { None };
    #[allow(unused_mut)]
    let mut pre: Vec<String> = Vec::new();
    #[cfg(target_os = "macos")]
    if let Some((_, p)) = &embed {
        pre = vec!["--embedded".into(), "--remote-debug".into(), format!("tcp://127.0.0.1:{p}")];
    }
    let opts = SpawnOptions {
        program: godot.to_string(),
        args: vec![
            "--path".into(), root.into(), "--windowed".into(),
        ].into_iter().chain(pre).chain([
            "--position".into(), format!("{x},{y}"),
            "--resolution".into(), format!("{w}x{h}"),
            "--".into(), format!("--lemon-port={port}"),
        ]).collect(),
        cwd: Some(root.to_string()),
        env: Default::default(),
        cols: 120,
        rows: 40,
    };
    let (id, pid) = ptys.spawn(opts, ch).map_err(|e| format!("{e:?}"))?;
    *state.0.lock().unwrap() = Some(Native {
        pty_id: id,
        pid,
        port,
        #[cfg(windows)]
        hwnd: None,
        #[cfg(target_os = "macos")]
        embed: embed.map(|(h, _)| h),
    });
    Ok(Started { id, pid })
}

/// Forwards one input event (from the editor's viewport overlay) to the game over the bridge.
/// macOS only: there the game window never takes focus, so Stage Manager keeps Lemon Engine in front.
#[cfg_attr(windows, allow(dead_code))]
pub fn send_input(state: &GodotNative, ev: &serde_json::Value) -> Result<(), String> {
    send(state, &serde_json::json!({ "input": ev }))
}

/// Sends one JSON message to the running game's bridge (no-op when nothing runs).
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
        let (x, y, w, h) = rect(win, &b, false)?;
        let parent = win.hwnd().map_err(|e| e.to_string())?.0 as isize;
        super::embed_windows::place(&mut n.hwnd, n.pid, parent, (x, y, w, h), b.visible);
        Ok(())
    }
    #[cfg(not(windows))]
    {
        if let Some(h) = &n.embed {
            let s = win.scale_factor().map_err(|e| e.to_string())?;
            h.place((b.x, b.y, b.width, b.height), b.visible, s);
            return Ok(());
        }
        // ponytail: HiDPI unverified (Godot position units on Retina) | upgrade: check in spike run
        let (x, y, w, h) = rect(win, &b, true)?;
        let msg = serde_json::json!({"x": x, "y": y, "w": w, "h": h, "visible": b.visible, "top": b.top});
        std::net::UdpSocket::bind("127.0.0.1:0")
            .and_then(|s| s.send_to(msg.to_string().as_bytes(), ("127.0.0.1", n.port)))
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
