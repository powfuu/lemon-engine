//! EOD-MFU animation engine. The bundled Node engine (`resources/eod-mfu`) renders the MFU's approved
//! animations exactly (hand-authored curves), far better than an image model. It needs Node plus the
//! native `@napi-rs/canvas` and `sharp`; the studio copies the engine to app-data on first run and
//! installs those deps from the public npm registry in the background, so it works on any machine with
//! Node. If Node is absent we say so instead of guessing.
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Emitter, Manager};

const NPM_REGISTRY: &str = "https://registry.npmjs.org";

/// Finds an executable by name in PATH and the usual install dirs (GUI apps get a bare PATH).
fn which(name: &str) -> Option<PathBuf> {
    let exe = if cfg!(windows) { format!("{name}.cmd") } else { name.to_string() };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    for d in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/opt/local/bin"] { dirs.push(PathBuf::from(d)); }
    if let Some(home) = std::env::var_os("HOME") {
        let nvm = Path::new(&home).join(".nvm/versions/node");
        if let Ok(rd) = std::fs::read_dir(&nvm) { for e in rd.flatten() { dirs.push(e.path().join("bin")); } }
        dirs.push(Path::new(&home).join(".volta/bin"));
    }
    #[cfg(windows)]
    for d in ["C:\\Program Files\\nodejs", "C:\\Program Files (x86)\\nodejs"] { dirs.push(PathBuf::from(d)); }
    for d in dirs {
        let p = d.join(&exe);
        if p.is_file() { return Some(p); }
        if cfg!(windows) { let p2 = d.join(format!("{name}.exe")); if p2.is_file() { return Some(p2); } }
    }
    None
}

fn node() -> Option<PathBuf> { which("node") }
fn npm() -> Option<PathBuf> { which("npm") }

/// Where the writable working copy of the engine lives.
fn engine_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("eod-mfu"))
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let (s, d) = (e.path(), to.join(e.file_name()));
        if s.is_dir() { copy_dir(&s, &d)?; } else { std::fs::copy(&s, &d)?; }
    }
    Ok(())
}

/// Copies the bundled engine into app-data if it is not there yet. Returns the working dir.
fn ensure_copied(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = engine_dir(app)?;
    if !dir.join("animar.cjs").is_file() {
        let src = app.path().resolve("resources/eod-mfu", tauri::path::BaseDirectory::Resource).map_err(|e| e.to_string())?;
        copy_dir(&src, &dir).map_err(|e| format!("No se pudo copiar el motor EOD: {e}"))?;
    }
    Ok(dir)
}

fn deps_ok(dir: &Path) -> bool { dir.join("node_modules/@napi-rs/canvas").exists() && dir.join("node_modules/sharp").exists() }

#[derive(Serialize)]
pub struct EodStatus { pub node: bool, pub ready: bool, pub dir: String }

#[tauri::command]
pub async fn eod_status(app: AppHandle) -> Result<EodStatus, String> {
    let dir = engine_dir(&app)?;
    Ok(EodStatus { node: node().is_some(), ready: deps_ok(&dir), dir: dir.to_string_lossy().into_owned() })
}

/// Ensures the engine is copied and its native deps are installed (public registry). Idempotent.
#[tauri::command]
pub async fn eod_install(app: AppHandle) -> Result<EodStatus, String> {
    let dir = ensure_copied(&app)?;
    if deps_ok(&dir) { return Ok(EodStatus { node: true, ready: true, dir: dir.to_string_lossy().into_owned() }); }
    let Some(npm) = npm() else { return Err("Node/npm no está instalado en este equipo. Instala Node 22+ para usar el motor EOD.".into()); };
    let _ = app.emit("eod-progress", "Instalando el motor de animación EOD (canvas, sharp)…");
    let dir2 = dir.clone();
    let args = ["install", "--registry", NPM_REGISTRY, "--no-audit", "--no-fund", "--no-save"];
    let out = tauri::async_runtime::spawn_blocking(move || {
        // On Windows, npm is a `.cmd` shim that must be run through the shell.
        if cfg!(windows) {
            Command::new("cmd").arg("/c").arg(&npm).args(args).current_dir(&dir2).output()
        } else {
            Command::new(&npm).args(args).current_dir(&dir2).output()
        }
    }).await.map_err(|e| e.to_string())?.map_err(|e| format!("npm falló: {e}"))?;
    if !deps_ok(&dir) {
        return Err(format!("No se pudieron instalar las dependencias del motor: {}", String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("")));
    }
    let _ = app.emit("eod-progress", "Motor EOD listo.");
    Ok(EodStatus { node: true, ready: true, dir: dir.to_string_lossy().into_owned() })
}

#[derive(Serialize)]
pub struct Movimiento { pub clave: String, pub nombre: String, pub fotogramas: u32, pub ms: u32, pub estado: String }

/// `node animar.cjs` lists every movement. Parses `01-02 Trote · 32 f · 800 ms · Aprobada`.
#[tauri::command]
pub async fn eod_list(app: AppHandle) -> Result<Vec<Movimiento>, String> {
    let dir = ensure_copied(&app)?;
    if !deps_ok(&dir) { return Err("El motor EOD todavía no está instalado.".into()); }
    let Some(node) = node() else { return Err("Node no está disponible.".into()); };
    let out = tauri::async_runtime::spawn_blocking(move || Command::new(node).arg("animar.cjs").current_dir(&dir).output())
        .await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout);
    Ok(text.lines().filter_map(|l| {
        let parts: Vec<&str> = l.split('·').map(str::trim).collect();
        let head = parts.first()?;
        let (clave, nombre) = head.split_once(' ')?;
        if !clave.contains('-') { return None; }
        Some(Movimiento {
            clave: clave.into(), nombre: nombre.into(),
            fotogramas: parts.get(1).and_then(|s| s.split_whitespace().next()).and_then(|s| s.parse().ok()).unwrap_or(0),
            ms: parts.get(2).and_then(|s| s.split_whitespace().next()).and_then(|s| s.parse().ok()).unwrap_or(0),
            estado: parts.get(3).map(|s| s.to_string()).unwrap_or_default(),
        })
    }).collect())
}

fn slugify(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' }).collect::<String>()
        .split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-")
}

/// Installs the EOD reference sheets into the project's knowledge (`.lemon/knowledge/eod-mfu/`) so
/// EVERY image generation (lemon-image) sends them as visual references — the "brain" that guides how
/// characters should look and move. Reads both the bundled engine and, if missing, the repo copy.
#[tauri::command]
pub async fn eod_install_brain(app: AppHandle, root: String) -> Result<Vec<String>, String> {
    let dir = ensure_copied(&app)?;
    let refs_src = dir.join("referencias");
    // Body + hands anatomy sheets and the A-pose turnaround: the visual quality bar.
    let wanted = [
        ("MFU-EOD-Referencia-Cuerpo.webp", refs_src.join("MFU-EOD-Referencia-Cuerpo.webp")),
        ("MFU-EOD-Referencia-Manos.webp", refs_src.join("MFU-EOD-Referencia-Manos.webp")),
        ("MFU-EOD-A-Pose-9x1.webp", refs_src.join("laminas").join("MFU-EOD-A-Pose-9x1.webp")),
        ("MFU-EOD-Manos-4x4.webp", refs_src.join("laminas").join("MFU-EOD-Manos-4x4.webp")),
    ];
    let kdir = Path::new(&root).join(".lemon").join("knowledge").join("eod-mfu");
    std::fs::create_dir_all(&kdir).map_err(|e| e.to_string())?;
    let mut names = Vec::new();
    for (name, src) in wanted {
        if src.is_file() { std::fs::copy(&src, kdir.join(name)).map_err(|e| e.to_string())?; names.push(name.to_string()); }
    }
    if names.is_empty() { return Err("No se encontraron las láminas de referencia del kit EOD.".into()); }
    std::fs::write(kdir.join("refs.json"), serde_json::to_string(&names).unwrap_or_default()).map_err(|e| e.to_string())?;
    // Register (or keep) the knowledge item so project_refs() sends these with every generation.
    let idx = Path::new(&root).join(".lemon").join("knowledge").join("index.json");
    let mut v: serde_json::Value = std::fs::read_to_string(&idx).ok().and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_else(|| serde_json::json!({ "items": [] }));
    let items = v["items"].as_array_mut().ok_or("index.json inválido")?;
    if !items.iter().any(|i| i["id"] == "eod-mfu") {
        items.push(serde_json::json!({ "id": "eod-mfu", "name": "Cerebro EOD · MFU", "enabled": true }));
    } else {
        for i in items.iter_mut() { if i["id"] == "eod-mfu" { i["enabled"] = serde_json::Value::Bool(true); } }
    }
    std::fs::write(&idx, serde_json::to_string_pretty(&v).unwrap_or_default()).map_err(|e| e.to_string())?;
    Ok(names)
}

/// Whether the EOD brain is installed in this project.
#[tauri::command]
pub async fn eod_brain_ready(root: String) -> Result<bool, String> {
    Ok(Path::new(&root).join(".lemon").join("knowledge").join("eod-mfu").join("refs.json").is_file())
}

#[derive(Serialize)]
pub struct Rendered { pub slug: String, pub anim: String, pub frames: usize }

/// Renders a movement with the engine and copies its frames + sheet into the project as an MFU
/// animation (`personajes2d/mfu/animaciones/<slug>/frame-NNN.webp` + `laminas/<slug>.webp`).
#[tauri::command]
pub async fn eod_render(app: AppHandle, root: String, clave: String) -> Result<Rendered, String> {
    let dir = ensure_copied(&app)?;
    if !deps_ok(&dir) { return Err("El motor EOD todavía no está instalado.".into()); }
    let Some(node) = node() else { return Err("Node no está disponible.".into()); };
    let clave2 = clave.clone();
    let dir2 = dir.clone();
    let out = tauri::async_runtime::spawn_blocking(move || {
        Command::new(node).args(["--expose-gc", "exportar.cjs", &clave2]).current_dir(&dir2).output()
    }).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!("El motor no pudo renderizar {clave}: {}", String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("")));
    }
    // Find the rendered movement folder: salida/<clave>/<NN-Nombre>/
    let salida = dir.join("salida").join(&clave);
    let moved = std::fs::read_dir(&salida).map_err(|e| e.to_string())?.flatten().map(|e| e.path()).find(|p| p.is_dir())
        .ok_or("El motor no dejó fotogramas.")?;
    let nombre = moved.file_name().and_then(|n| n.to_str()).unwrap_or(&clave);
    let slug = slugify(nombre);
    // Copy frames (sorted) → personajes2d/mfu/animaciones/<slug>/frame-NNN.webp
    let dest = Path::new(&root).join("personajes2d").join("mfu").join("animaciones").join(&slug);
    let _ = std::fs::remove_dir_all(&dest);
    std::fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    let mut frames: Vec<PathBuf> = std::fs::read_dir(moved.join("individuales")).map_err(|e| e.to_string())?.flatten()
        .map(|e| e.path()).filter(|p| p.extension().and_then(|x| x.to_str()) == Some("webp")).collect();
    frames.sort();
    for (i, f) in frames.iter().enumerate() {
        std::fs::copy(f, dest.join(format!("frame-{i:03}.webp"))).map_err(|e| e.to_string())?;
    }
    // Copy the assembled sheet → personajes2d/mfu/laminas/<slug>.webp
    if let Some(sheet) = std::fs::read_dir(moved.join("laminas")).ok().and_then(|rd| rd.flatten().map(|e| e.path()).find(|p| p.extension().and_then(|x| x.to_str()) == Some("webp"))) {
        let lam = Path::new(&root).join("personajes2d").join("mfu").join("laminas");
        std::fs::create_dir_all(&lam).map_err(|e| e.to_string())?;
        let _ = std::fs::copy(&sheet, lam.join(format!("{slug}.webp")));
    }
    // Seed the MFU turnaround (9 views) from the engine's references, once.
    let poses = Path::new(&root).join("personajes2d").join("mfu").join("individuales");
    if !poses.join("pose-000.webp").exists() {
        if let Ok(rd) = std::fs::read_dir(dir.join("referencias").join("individuales")) {
            let mut views: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("MFU-Pose")) && p.extension().and_then(|x| x.to_str()) == Some("webp")).collect();
            views.sort();
            let angles = ["000", "022-5", "045", "067-5", "090", "112-5", "135", "157-5", "180"];
            std::fs::create_dir_all(&poses).map_err(|e| e.to_string())?;
            for (p, a) in views.iter().zip(angles.iter()) { let _ = std::fs::copy(p, poses.join(format!("pose-{a}.webp"))); }
            let _ = std::fs::write(poses.join(".original"), "");
        }
    }
    Ok(Rendered { slug, anim: nombre.into(), frames: frames.len() })
}
