//! Godot binary detection and headless web export.
pub mod native;
pub mod variant;
#[cfg(target_os = "macos")]
pub mod embed_macos;
pub mod watch;
#[cfg(windows)]
pub mod embed_windows;

use serde::Serialize;
use std::path::{Path, PathBuf};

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

fn version_of(bin: &str) -> Result<String, String> {
    let out = crate::process::command(bin)
        .arg("--version")
        .output()
        .map_err(|e| format!("No se pudo ejecutar Godot ({bin}): {e}"))?;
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

pub fn export_web(godot: &str, root: &str, out_dir: &Path) -> Result<(), String> {
    let root_p = Path::new(root);
    if !root_p.join("project.godot").is_file() {
        return Err("La carpeta no contiene project.godot".into());
    }
    let cfg_path = root_p.join("export_presets.cfg");
    let cfg = std::fs::read_to_string(&cfg_path).unwrap_or_default();
    if !has_web_preset(&cfg) {
        // Configure it for the user instead of sending them to Godot's export dialog.
        std::fs::write(&cfg_path, with_web_preset(&cfg)).map_err(|e| format!("No se pudo crear el preset Web: {e}"))?;
    }
    std::fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let out = crate::process::command(godot)
        .args(["--headless", "--path", root, "--export-debug", "Web"])
        .arg(out_dir.join("index.html"))
        .output()
        .map_err(|e| format!("No se pudo ejecutar Godot: {e}"))?;
    let stderr = String::from_utf8_lossy(&out.stderr);
    if stderr.to_lowercase().contains("export template") {
        let ver = version_of(godot).unwrap_or_default();
        return Err(format!("Faltan las plantillas de exportación de Godot {ver} (Editor → Gestionar plantillas de exportación)"));
    }
    if !out.status.success() {
        let lines: Vec<&str> = stderr.lines().collect();
        return Err(lines[lines.len().saturating_sub(20)..].join("\n"));
    }
    Ok(())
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
