//! Installs the Godot editor and its export templates when they are missing (macOS + Windows).
//! Official GitHub release assets, verified against the release's SHA512-SUMS.txt,
//! unpacked into the app's data dir (editor) and Godot's own templates dir. No admin rights.

use crate::godot::{self, GodotInfo};
use futures_util::StreamExt;
use serde::Serialize;
use sha2::{digest::DynDigest, Digest, Sha512};
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{ipc::Channel, AppHandle, Manager};

pub const VERSION: &str = "4.6.3";
const BASE: &str = "https://github.com/godotengine/godot/releases/download/4.6.3-stable/";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub id: String,
    pub label: String,
    /// "download" | "verify" | "extract" | "done" | "error"
    pub phase: String,
    pub received: u64,
    pub total: Option<u64>,
    pub message: Option<String>,
}

fn editor_asset() -> Result<&'static str, String> {
    if cfg!(target_os = "macos") {
        Ok("Godot_v4.6.3-stable_macos.universal.zip")
    } else if cfg!(all(windows, target_arch = "aarch64")) {
        Ok("Godot_v4.6.3-stable_windows_arm64.exe.zip")
    } else if cfg!(windows) {
        Ok("Godot_v4.6.3-stable_win64.exe.zip")
    } else {
        Err("Instalación automática solo disponible en macOS y Windows".into())
    }
}

/// Godot's export_templates/<version>.stable folder for this user.
fn templates_dir() -> Option<PathBuf> {
    let base = if cfg!(target_os = "macos") {
        PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support/Godot")
    } else if cfg!(windows) {
        PathBuf::from(std::env::var_os("APPDATA")?).join("Godot")
    } else {
        PathBuf::from(std::env::var_os("HOME")?).join(".local/share/godot")
    };
    Some(base.join("export_templates").join(format!("{VERSION}.stable")))
}

/// Executable inside an unpacked editor folder.
fn editor_binary(dir: &Path) -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        let p = dir.join("Godot.app/Contents/MacOS/Godot");
        return p.is_file().then_some(p);
    }
    std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).find(|p| {
        let n = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
        n.ends_with(".exe") && !n.contains("console")
    })
}

/// Expected SHA-512 of `asset` from the release's checksum list.
fn expected_sum(sums: &str, asset: &str) -> Option<String> {
    sums.lines().find_map(|l| {
        let mut it = l.split_whitespace();
        let (h, name) = (it.next()?, it.next()?);
        (name.trim_start_matches('*') == asset).then(|| h.to_lowercase())
    })
}

/// Streams `base`+`asset` to disk and discards it unless `hasher` ends up matching `sum`.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn download(client: &reqwest::Client, base: &str, asset: &str, mut hasher: Box<dyn DynDigest + Send>, sum: &str, to: &Path, label: &str, ch: &Channel<Progress>) -> Result<(), String> {
    let p = |phase: &str, received, total, message: Option<String>| Progress { id: asset.into(), label: label.into(), phase: phase.into(), received, total, message };
    let _ = ch.send(p("download", 0, None, None));
    let res = client.get(format!("{base}{asset}")).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("Descarga fallida: {e}"))?;
    let total = res.content_length();
    let mut file = std::fs::File::create(to).map_err(|e| e.to_string())?;
    let (mut got, mut last) = (0u64, 0u64);
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Descarga interrumpida: {e}"))?;
        hasher.update(&chunk);
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        got += chunk.len() as u64;
        if got - last > 512 * 1024 {
            last = got;
            let _ = ch.send(p("download", got, total, None));
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    let _ = ch.send(p("verify", got, total, None));
    let hex: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if hex != sum {
        let _ = std::fs::remove_file(to);
        return Err(format!("La suma de verificación de {asset} no coincide: descarga descartada"));
    }
    Ok(())
}

/// Unpacks `zip` into `dest`, optionally dropping a leading folder (`templates/` in .tpz).
/// `enclosed_name` rejects absolute paths and `..` (zip-slip).
pub(crate) fn extract(zip: &Path, dest: &Path, strip: Option<&str>) -> Result<(), String> {
    let f = std::fs::File::open(zip).map_err(|e| e.to_string())?;
    let mut ar = zip::ZipArchive::new(f).map_err(|e| e.to_string())?;
    for i in 0..ar.len() {
        let mut e = ar.by_index(i).map_err(|e| e.to_string())?;
        let Some(rel) = e.enclosed_name() else { continue };
        let rel = match strip {
            Some(s) => match rel.strip_prefix(s) { Ok(r) => r.to_path_buf(), Err(_) => continue },
            None => rel,
        };
        if rel.as_os_str().is_empty() {
            continue;
        }
        let out = dest.join(&rel);
        if e.is_dir() {
            std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(p) = out.parent() {
            std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        let mut w = std::fs::File::create(&out).map_err(|e| e.to_string())?;
        std::io::copy(&mut e, &mut w).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        if let Some(mode) = e.unix_mode() {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&out, std::fs::Permissions::from_mode(mode & 0o755));
        }
    }
    Ok(())
}

async fn install_asset(client: &reqwest::Client, sums: &str, asset: &str, label: &str, tmp: &Path, dest: &Path, strip: Option<&str>, ch: &Channel<Progress>) -> Result<(), String> {
    let sum = expected_sum(sums, asset).ok_or_else(|| format!("{asset} no aparece en SHA512-SUMS.txt"))?;
    let file = tmp.join(asset);
    download(client, BASE, asset, Box::new(Sha512::new()), &sum, &file, label, ch).await?;
    let _ = ch.send(Progress { id: asset.into(), label: label.into(), phase: "extract".into(), received: 0, total: None, message: None });
    let scratch = tempfile::tempdir_in(dest.parent().ok_or("Destino inválido")?).map_err(|e| e.to_string())?;
    let staging = scratch.path().join("unpacked");
    let (f, s, prefix) = (file.clone(), staging.clone(), strip.map(str::to_string));
    tauri::async_runtime::spawn_blocking(move || extract(&f, &s, prefix.as_deref())).await.map_err(|e| e.to_string())??;
    if strip == Some("templates") && dest.exists() {
        // Repair incomplete installations without deleting custom templates.
        for name in WEB_DEBUG {
            let target = dest.join(name);
            if !valid_file(&target) {
                std::fs::copy(staging.join(name), target).map_err(|e| format!("{name}: {e}"))?;
            }
        }
    } else {
        if dest.exists() { std::fs::remove_dir_all(dest).map_err(|e| e.to_string())?; }
        std::fs::rename(&staging, dest).map_err(|e| e.to_string())?;
    }
    let _ = std::fs::remove_file(&file);
    let _ = ch.send(Progress { id: asset.into(), label: label.into(), phase: "done".into(), received: 0, total: None, message: None });
    Ok(())
}

pub(crate) fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().user_agent("LemonMotor")
        .connect_timeout(std::time::Duration::from_secs(20))
        .read_timeout(std::time::Duration::from_secs(60))
        .build().map_err(|e| e.to_string())
}

/// Path of the app-managed editor, if already installed.
#[tauri::command]
pub fn godot_installed(app: AppHandle) -> Option<String> {
    let dir = app.path().app_data_dir().ok()?.join("godot").join(VERSION);
    editor_binary(&dir).map(|p| p.to_string_lossy().into_owned())
}

/// Installs whatever is missing (editor and/or export templates) and returns the editor.
#[tauri::command]
pub async fn godot_install(app: AppHandle, on_progress: Channel<Progress>) -> Result<GodotInfo, String> {
    let editor_dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("godot").join(VERSION);
    let tmp = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("downloads");
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(editor_dir.parent().unwrap()).map_err(|e| e.to_string())?;
    let client = client()?;
    let need_editor = editor_binary(&editor_dir).is_none();
    let tpl = templates_dir().ok_or("No se pudo ubicar la carpeta de plantillas de Godot")?;
    let need_tpl = !web_ready(&tpl);
    if need_editor || need_tpl {
        let sums = client.get(format!("{BASE}SHA512-SUMS.txt")).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("Sin conexión con GitHub: {e}"))?
            .text().await.map_err(|e| e.to_string())?;
        if need_editor {
            install_asset(&client, &sums, editor_asset()?, &format!("Godot {VERSION}"), &tmp, &editor_dir, None, &on_progress).await?;
        }
        if need_tpl {
            std::fs::create_dir_all(tpl.parent().unwrap()).map_err(|e| e.to_string())?;
            install_asset(&client, &sums, "Godot_v4.6.3-stable_export_templates.tpz", "Plantillas de exportación", &tmp, &tpl, Some("templates"), &on_progress).await?;
        }
    }
    let bin = editor_binary(&editor_dir).ok_or("Godot se descargó pero no se encontró el ejecutable")?;
    godot::detect(&bin.to_string_lossy())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_templates_alone_cannot_run_preview() {
        let dir = tempfile::tempdir().unwrap();
        let add = |name| std::fs::write(dir.path().join(name), b"test").unwrap();
        add("web_nothreads_release.zip");
        assert!(!web_ready(dir.path()));
        add("web_debug.zip");
        assert!(!web_ready(dir.path()));
        add("web_nothreads_debug.zip");
        assert!(web_ready(dir.path()));
    }

    #[test]
    fn finds_checksum_for_asset() {
        let sums = "abc123  Godot_v4.6.3-stable_win64.exe.zip\nDEF456 *Godot_v4.6.3-stable_export_templates.tpz\n";
        assert_eq!(expected_sum(sums, "Godot_v4.6.3-stable_win64.exe.zip").as_deref(), Some("abc123"));
        assert_eq!(expected_sum(sums, "Godot_v4.6.3-stable_export_templates.tpz").as_deref(), Some("def456"));
        assert_eq!(expected_sum(sums, "nope.zip"), None);
    }

    #[test]
    fn extract_strips_prefix_and_blocks_escape() {
        let dir = std::env::temp_dir().join(format!("lemon-zip-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let zp = dir.join("t.zip");
        {
            let mut w = zip::ZipWriter::new(std::fs::File::create(&zp).unwrap());
            let o = zip::write::SimpleFileOptions::default();
            w.start_file("templates/version.txt", o).unwrap();
            w.write_all(b"4.6.3.stable").unwrap();
            w.start_file("../evil.txt", o).unwrap();
            w.write_all(b"x").unwrap();
            w.finish().unwrap();
        }
        let out = dir.join("out");
        extract(&zp, &out, Some("templates")).unwrap();
        assert_eq!(std::fs::read_to_string(out.join("version.txt")).unwrap(), "4.6.3.stable");
        assert!(!dir.join("evil.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

const WEB_DEBUG: [&str; 2] = ["web_nothreads_debug.zip", "web_debug.zip"];
fn valid_file(path: &Path) -> bool {
    path.metadata().is_ok_and(|m| m.is_file() && m.len() > 0)
}
fn web_ready(dir: &Path) -> bool {
    WEB_DEBUG.iter().all(|name| valid_file(&dir.join(name)))
}

/// Check the templates used by --export-debug.
#[tauri::command]
pub fn godot_templates_ok() -> bool {
    templates_dir().is_some_and(|t| web_ready(&t))
}
