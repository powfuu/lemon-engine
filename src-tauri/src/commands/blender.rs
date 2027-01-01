//! 3D tab: installs Blender (macOS + Windows, like Godot) and runs lemon3d models.
use super::installer::{client, download, extract, Progress};
use crate::blender::{self, Killer, Placed, VERSION};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{ipc::Channel, AppHandle, Manager, State};

const BASE: &str = "https://download.blender.org/release/Blender5.2/";
/// Official SHA-256 (blender-5.2.6.sha256), pinned here so a changed file on the server is refused too.
const ASSETS: [(&str, &str); 3] = [
    ("blender-5.2.6-macos-arm64.dmg", "443a85db32d012141f7420a656f6eea6199a93e29fa32d306de087bb4b48abde"),
    ("blender-5.2.6-windows-x64.zip", "005457c5228eb777adadc3587a8d8eef864cac730b92001f6cffd1918c1f033e"),
    ("blender-5.2.6-windows-arm64.zip", "8f53dbbbbae93344e283a7e8e083cdcb25f17fead12dd4517810db0ea6de4c11"),
];

fn asset_for(os: &str, arch: &str) -> Result<(&'static str, &'static str), String> {
    match (os, arch) {
        ("macos", "aarch64") => Ok(ASSETS[0]),
        ("macos", _) => Err("Blender ya no publica versión para Mac con Intel. Instala Blender 4.5 LTS desde blender.org y Lemon Studio lo usará.".into()),
        ("windows", "aarch64") => Ok(ASSETS[2]),
        ("windows", _) => Ok(ASSETS[1]),
        _ => Err("Instalación automática solo disponible en macOS y Windows".into()),
    }
}

#[derive(Serialize)]
pub struct BlenderInfo {
    path: String,
    version: String,
}

fn managed_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("blender").join(VERSION))
}

fn lib_base(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn use_it(bin: PathBuf) -> Result<BlenderInfo, String> {
    let version = blender::probe(&bin)?;
    blender::set_current(Some(bin.clone()));
    Ok(BlenderInfo { path: bin.to_string_lossy().into_owned(), version })
}

/// The studio's own Blender, or a recent one the user already has. None when it must be installed.
#[tauri::command]
pub async fn blender_detect(app: AppHandle) -> Result<Option<BlenderInfo>, String> {
    let own = blender::binary_in(&managed_dir(&app)?);
    tauri::async_runtime::spawn_blocking(move || own.into_iter().chain(blender::system_candidates()).find_map(|b| use_it(b).ok()))
        .await
        .map_err(|e| e.to_string())
}

/// Unpacks the downloaded file into `dest` (a folder that does not exist yet).
fn unpack(file: &Path, dest: &Path) -> Result<(), String> {
    if file.extension().is_none_or(|e| e != "dmg") {
        return extract(file, dest, None);
    }
    let mount = tempfile::tempdir().map_err(|e| e.to_string())?;
    let run = |prog: &str, args: &[&std::ffi::OsStr]| -> Result<(), String> {
        let o = crate::process::command(prog).args(args).output().map_err(|e| e.to_string())?;
        if o.status.success() { Ok(()) } else { Err(format!("{prog}: {}", String::from_utf8_lossy(&o.stderr).trim())) }
    };
    let at = mount.path().as_os_str();
    run("/usr/bin/hdiutil", &["attach".as_ref(), "-nobrowse".as_ref(), "-readonly".as_ref(), "-noautoopen".as_ref(), "-mountpoint".as_ref(), at, file.as_os_str()])?;
    let copied = std::fs::create_dir_all(dest).map_err(|e| e.to_string()).and_then(|_| {
        run("/usr/bin/ditto", &[mount.path().join("Blender.app").as_os_str(), dest.join("Blender.app").as_os_str()])
    });
    let _ = run("/usr/bin/hdiutil", &["detach".as_ref(), at, "-force".as_ref()]);
    copied
}

#[tauri::command]
pub async fn blender_install(app: AppHandle, on_progress: Channel<Progress>) -> Result<BlenderInfo, String> {
    let dir = managed_dir(&app)?;
    if blender::binary_in(&dir).is_none() {
        let (asset, sum) = asset_for(std::env::consts::OS, std::env::consts::ARCH)?;
        let label = format!("Blender {VERSION}");
        let send = |phase: &str| { let _ = on_progress.send(Progress { id: asset.into(), label: label.clone(), phase: phase.into(), received: 0, total: None, message: None }); };
        let tmp = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("downloads");
        let parent = dir.parent().ok_or("Destino inválido")?.to_path_buf();
        for d in [&tmp, &parent] { std::fs::create_dir_all(d).map_err(|e| e.to_string())?; }
        let file = tmp.join(asset);
        download(&client()?, BASE, asset, Box::new(Sha256::new()), sum, &file, &label, &on_progress).await?;
        send("extract");
        // Staged next to its final place: a half-unpacked Blender is never taken for a good one.
        let scratch = tempfile::tempdir_in(&parent).map_err(|e| e.to_string())?;
        let staging = scratch.path().join("b");
        let (f, s) = (file.clone(), staging.clone());
        tauri::async_runtime::spawn_blocking(move || unpack(&f, &s)).await.map_err(|e| e.to_string())??;
        blender::binary_in(&staging).ok_or("Blender se descargó pero no se encontró el ejecutable")?;
        if dir.exists() { std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?; }
        std::fs::rename(&staging, &dir).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(&file);
        send("done");
    }
    let bin = blender::binary_in(&dir).ok_or("No se encontró Blender")?;
    tauri::async_runtime::spawn_blocking(move || use_it(bin)).await.map_err(|e| e.to_string())?
}

#[derive(Default)]
pub struct ModelRuns(Mutex<HashMap<String, Killer>>);

impl ModelRuns {
    pub fn kill_all(&self) {
        self.0.lock().unwrap().drain().for_each(|(_, k)| k.kill());
    }
}

/// Runs a lemon3d order for a model and returns its JSON result.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn model3d_run(app: AppHandle, runs: State<'_, ModelRuns>, run_id: String, root: String, cmd: String, slug: String, extra: Vec<String>, on_step: Channel<String>) -> Result<String, String> {
    if !matches!(cmd.as_str(), "build" | "check" | "render" | "sheet") {
        return Err("Orden desconocida".into());
    }
    let bin = blender::current().ok_or("Blender aún no está listo")?;
    let base = lib_base(&app)?;
    let killer = Killer::default();
    runs.0.lock().unwrap().insert(run_id.clone(), killer.clone());
    let res = tauri::async_runtime::spawn_blocking(move || {
        blender::run(&bin, &base, Path::new(&root), &cmd, &slug, &extra, Duration::from_secs(300), &killer, &|s| { let _ = on_step.send(s.to_string()); })
    }).await.map_err(|e| e.to_string());
    runs.0.lock().unwrap().remove(&run_id);
    res?
}

#[tauri::command]
pub fn model3d_cancel(runs: State<ModelRuns>, run_id: String) {
    if let Some(k) = runs.0.lock().unwrap().remove(&run_id) { k.kill(); }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelEntry {
    slug: String,
    /// Changes when the sources change (model.py, params.json, refs).
    source: u64,
    /// When the last result was written; 0 = never built.
    built: u64,
    files: Vec<String>,
    refs: Vec<String>,
    placed: bool,
}

fn ms(p: &Path) -> u64 {
    p.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

fn names(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.path().is_file()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| !n.starts_with('.')).collect();
    v.sort();
    v
}

pub fn list(root: &Path) -> Vec<ModelEntry> {
    blender::models(root).into_iter().map(|slug| {
        let dir = root.join("models3d").join(&slug);
        let out = blender::out_dir(root, &slug);
        let refs = names(&dir.join("refs"));
        let source = [dir.join("model.py"), dir.join("params.json"), root.join("models3d/comun.py")].iter().map(|p| ms(p)).chain(refs.iter().map(|r| ms(&dir.join("refs").join(r)))).max().unwrap_or(0);
        ModelEntry { source, built: ms(&out.join("report.json")), files: names(&out), refs, placed: root.join(blender::MODELS_DIR).join(&slug).is_dir(), slug }
    }).collect()
}

#[tauri::command]
pub async fn model3d_list(root: String) -> Result<Vec<ModelEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || list(Path::new(&root))).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn model3d_place(app: AppHandle, godot: String, root: String, slug: String, sheet: bool, overwrite: bool) -> Result<Placed, String> {
    let base = lib_base(&app)?;
    tauri::async_runtime::spawn_blocking(move || blender::place(Path::new(&godot), &base, Path::new(&root), &slug, sheet, overwrite)).await.map_err(|e| e.to_string())?
}

fn source_dir(root: &str, slug: &str) -> Result<PathBuf, String> {
    let dir = Path::new(root).join("models3d").join(slug);
    if blender::valid_slug(slug) && dir.join("model.py").is_file() { Ok(dir) } else { Err(format!("No existe el modelo '{slug}'")) }
}

/// Sends a model's sources to the system trash (recoverable). What was placed in the game stays.
#[tauri::command]
pub fn model3d_trash(root: String, slug: String) -> Result<(), String> {
    let dir = source_dir(&root, &slug)?;
    trash::delete(&dir).map_err(|e| format!("No se pudo mover a la papelera: {e}"))?;
    let _ = std::fs::remove_dir_all(blender::out_dir(Path::new(&root), &slug)); // generated cache
    Ok(())
}

/// New model starting from another one (its code and parameters, not its references).
#[tauri::command]
pub fn model3d_duplicate(root: String, slug: String, to: String) -> Result<(), String> {
    let from = source_dir(&root, &slug)?;
    let dest = Path::new(&root).join("models3d").join(&to);
    if !blender::valid_slug(&to) || dest.exists() {
        return Err(format!("Ya existe o no es válido: '{to}'"));
    }
    std::fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    for f in ["model.py", "params.json"] {
        if from.join(f).is_file() { std::fs::copy(from.join(f), dest.join(f)).map_err(|e| e.to_string())?; }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // lemon-3d-studio-AC-1
    #[test]
    fn each_computer_gets_its_blender() {
        assert!(asset_for("macos", "aarch64").unwrap().0.ends_with("macos-arm64.dmg"));
        assert!(asset_for("windows", "x86_64").unwrap().0.ends_with("windows-x64.zip"));
        assert!(asset_for("windows", "aarch64").unwrap().0.ends_with("windows-arm64.zip"));
        assert!(asset_for("macos", "x86_64").unwrap_err().contains("4.5"));
        assert!(ASSETS.iter().all(|(n, s)| n.contains(VERSION) && s.len() == 64));
    }

    // lemon-3d-studio-AC-1
    #[test]
    fn altered_download_is_discarded() {
        use std::io::{Read, Write};
        let srv = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/", srv.local_addr().unwrap());
        std::thread::spawn(move || for s in srv.incoming().take(2) {
            let mut s = s.unwrap();
            let _ = s.read(&mut [0u8; 2048]);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nhola");
        });
        let d = tempfile::tempdir().unwrap();
        let to = d.path().join("b.zip");
        let ch = Channel::new(|_| Ok(()));
        let c = client().unwrap();
        let get = |sum: &str| tauri::async_runtime::block_on(download(&c, &base, "b.zip", Box::new(Sha256::new()), sum, &to, "B", &ch));
        assert!(get(&"0".repeat(64)).unwrap_err().contains("no coincide"));
        assert!(!to.exists());
        get("b221d9dbb083a7f33428d7c2a3c3198ae925614d70210e28716ccaa7cd4ddb79").unwrap();
        assert!(to.exists());
    }

    // lemon-3d-studio-AC-8
    #[test]
    fn list_reports_sources_results_and_references() {
        let d = tempfile::tempdir().unwrap();
        let m = d.path().join("models3d/eva");
        std::fs::create_dir_all(m.join("refs")).unwrap();
        std::fs::create_dir_all(d.path().join("models3d/vacio")).unwrap();
        std::fs::write(m.join("model.py"), "x").unwrap();
        std::fs::write(m.join("refs/front.png"), "x").unwrap();
        let l = list(d.path());
        assert_eq!((l.len(), l[0].slug.as_str(), l[0].built, l[0].placed), (1, "eva", 0, false));
        assert!(l[0].source > 0 && l[0].refs == ["front.png"]);
        let root = d.path().to_string_lossy().into_owned();
        model3d_duplicate(root.clone(), "eva".into(), "eva_2".into()).unwrap();
        assert_eq!(list(d.path()).len(), 2);
        assert!(model3d_duplicate(root.clone(), "eva".into(), "eva_2".into()).is_err(), "never over another model");
        assert!(model3d_trash(root, "../models3d/eva".into()).is_err());
    }
}
