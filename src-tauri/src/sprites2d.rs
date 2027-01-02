//! 2D character tab. Every character/enemy lives in `personajes2d/{slug}/` with the same layout as
//! Desktop/MFU (trimmed): `individuales/` (one WEBP per angle), `laminas/` (assembled spritesheets),
//! `personaje.json` (the spec). The agent draws a turnaround/animation strip with `lemon-image`; this
//! slices it into the individual WEBP frames and assembles the sheets (`lemon-2d slice` / `sheet`).
use image::{imageops, ImageFormat, RgbaImage};
use serde::Serialize;
use std::path::{Path, PathBuf};

pub const CMD: &str = "lemon-2d";

/// The MFU turnaround angles, front → back. Mirrors src-tauri/resources/lemon2d/mfu-preset.json.
const ANGLES: [f32; 9] = [0.0, 22.5, 45.0, 67.5, 90.0, 112.5, 135.0, 157.5, 180.0];

fn pose_file(g: f32) -> String {
    let whole = format!("{:03}", g.trunc() as i32);
    let frac = ((g.fract()) * 10.0).round() as i32;
    if frac != 0 { format!("pose-{whole}-{frac}.webp") } else { format!("pose-{whole}.webp") }
}

fn char_dir(root: &Path, slug: &str) -> PathBuf { root.join("personajes2d").join(slug) }

fn load(path: &Path) -> Option<RgbaImage> { image::open(path).ok().map(|i| i.into_rgba8()) }

/// Loads a pose/frame reading the new WEBP or the legacy PNG next to it.
fn load_any(path_webp: &Path) -> Option<RgbaImage> {
    load(path_webp).or_else(|| load(&path_webp.with_extension("png")))
}

fn save_webp(path: &Path, img: &RgbaImage) -> Result<(), String> {
    if let Some(d) = path.parent() { std::fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    img.save_with_format(path, ImageFormat::WebP).map_err(|e| e.to_string())
}

fn crop(src: &RgbaImage, x: u32, y: u32, w: u32, h: u32) -> RgbaImage {
    imageops::crop_imm(src, x.min(src.width()), y.min(src.height()), w, h).to_image()
}

/// Removes the faint "haze/glow" the image model leaves around sprites: near-transparent pixels become
/// fully transparent. Conservative threshold so real anti-aliased edges (higher alpha) survive.
fn clean_alpha(img: &mut RgbaImage) {
    for p in img.pixels_mut() {
        if p[3] < 40 { *p = image::Rgba([0, 0, 0, 0]); }
    }
}

/// Overlays `src` onto `dst` at cell (col, row), centred horizontally and bottom-aligned (feet on pivot).
fn blit(dst: &mut RgbaImage, src: &RgbaImage, col: u32, row: u32, cw: u32, ch: u32) {
    let ox = col * cw + cw.saturating_sub(src.width()) / 2;
    let oy = row * ch + ch.saturating_sub(src.height());
    imageops::overlay(dst, src, ox as i64, oy as i64);
}

#[derive(Serialize)]
pub struct SheetInfo { pub slug: String, pub cell: [u32; 2], pub frames: usize, pub missing: Vec<f32>, pub layouts: Vec<String>, pub animations: Vec<String> }

fn build_anim(dir: &Path, name: &str) -> Option<(String, usize, [u32; 2])> {
    let folder = dir.join("animaciones").join(name);
    let mut frames: Vec<PathBuf> = std::fs::read_dir(&folder).ok()?.flatten().map(|e| e.path())
        .filter(|p| matches!(p.extension().and_then(|x| x.to_str()), Some("webp" | "png")) && p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("frame-"))).collect();
    frames.sort();
    let imgs: Vec<RgbaImage> = frames.iter().filter_map(|p| load(p)).collect();
    if imgs.is_empty() { return None; }
    let (cw, ch) = (imgs.iter().map(|i| i.width()).max()?, imgs.iter().map(|i| i.height()).max()?);
    let mut sheet = RgbaImage::new(cw * imgs.len() as u32, ch);
    for (i, src) in imgs.iter().enumerate() { blit(&mut sheet, src, i as u32, 0, cw, ch); }
    save_webp(&dir.join("laminas").join(format!("{name}.webp")), &sheet).ok()?;
    Some((name.to_string(), imgs.len(), [cw, ch]))
}

/// Assembles `individuales/pose-*.webp` into `laminas/apose-9x1.webp` and `apose-3x3.webp`, builds a
/// sheet per animation folder, and writes `personaje.json`.
pub fn build_sheet(root: &Path, slug: &str) -> Result<SheetInfo, String> {
    let dir = char_dir(root, slug);
    let poses: Vec<(f32, Option<RgbaImage>)> = ANGLES.iter().map(|&g| (g, load_any(&dir.join("individuales").join(pose_file(g))))).collect();
    let present: Vec<&RgbaImage> = poses.iter().filter_map(|(_, i)| i.as_ref()).collect();
    if present.is_empty() { return Err("Aún no hay ángulos generados en individuales/.".into()); }
    let cell_w = present.iter().map(|i| i.width()).max().unwrap();
    let cell_h = present.iter().map(|i| i.height()).max().unwrap();
    let missing: Vec<f32> = poses.iter().filter(|(_, i)| i.is_none()).map(|(g, _)| *g).collect();

    let mut row = RgbaImage::new(cell_w * ANGLES.len() as u32, cell_h);
    for (i, (_, img)) in poses.iter().enumerate() {
        if let Some(src) = img { blit(&mut row, src, i as u32, 0, cell_w, cell_h); }
    }
    save_webp(&dir.join("laminas").join("apose-9x1.webp"), &row)?;
    let mut grid = RgbaImage::new(cell_w * 3, cell_h * 3);
    for (i, (_, img)) in poses.iter().enumerate() {
        if let Some(src) = img { blit(&mut grid, src, (i % 3) as u32, (i / 3) as u32, cell_w, cell_h); }
    }
    save_webp(&dir.join("laminas").join("apose-3x3.webp"), &grid)?;

    let mut anims: Vec<(String, usize, [u32; 2])> = Vec::new();
    if let Ok(rd) = std::fs::read_dir(dir.join("animaciones")) {
        let mut names: Vec<String> = rd.flatten().filter(|e| e.path().is_dir()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| !n.starts_with('.')).collect();
        names.sort();
        for n in names { if let Some(a) = build_anim(&dir, &n) { anims.push(a); } }
    }

    let spec = serde_json::json!({
        "personaje": slug,
        "piel": ["#FAEBD4", "#E2B7A0", "#CC947A"],
        "linea": "#1D0304",
        "orden": "Por filas, de izquierda a derecha y de arriba abajo",
        "vistas": {
            "celda_px": [cell_w, cell_h],
            "pivote_px": [cell_w / 2, cell_h.saturating_sub(1)],
            "variantes": ["9x1", "3x3"],
            "archivos": ANGLES.iter().map(|&g| serde_json::json!({ "grados": g, "imagen": format!("individuales/{}", pose_file(g)) })).collect::<Vec<_>>(),
            "laminas": { "9x1": "laminas/apose-9x1.webp", "3x3": "laminas/apose-3x3.webp" },
        },
        "animaciones": anims.iter().map(|(n, f, c)| serde_json::json!({ "nombre": n, "fotogramas": f, "celda_px": c, "lamina": format!("laminas/{n}.webp") })).collect::<Vec<_>>(),
    });
    std::fs::write(dir.join("personaje.json"), serde_json::to_string_pretty(&spec).unwrap_or_default()).map_err(|e| e.to_string())?;
    Ok(SheetInfo { slug: slug.into(), cell: [cell_w, cell_h], frames: present.len(), missing, layouts: vec!["9x1".into(), "3x3".into()], animations: anims.into_iter().map(|(n, _, _)| n).collect() })
}

/// Cuts a turnaround strip into the individual angle WEBP files. `keep_front` skips 0° (kept original).
pub fn slice_strip(root: &Path, slug: &str, from: &Path, cols: u32, rows: u32, keep_front: bool) -> Result<Vec<f32>, String> {
    let mut img = load(from).ok_or_else(|| format!("No se pudo leer la imagen {}", from.display()))?;
    clean_alpha(&mut img);
    let angles: Vec<f32> = if keep_front { ANGLES[1..].to_vec() } else { ANGLES.to_vec() };
    let (cols, rows) = (cols.max(1), rows.max(1));
    let (cw, ch) = (img.width() / cols, img.height() / rows);
    if cw == 0 || ch == 0 { return Err("La imagen es demasiado pequeña para recortarla.".into()); }
    let dir = char_dir(root, slug).join("individuales");
    let mut done = Vec::new();
    for (idx, &g) in angles.iter().enumerate() {
        let idx = idx as u32;
        if idx >= cols * rows { break; }
        save_webp(&dir.join(pose_file(g)), &crop(&img, (idx % cols) * cw, (idx / cols) * ch, cw, ch))?;
        done.push(g);
    }
    Ok(done)
}

/// Cuts an animation strip into `animaciones/<anim>/frame-NN.webp`, numbering from `start` (so several
/// strips can be appended into one long, smooth animation).
pub fn slice_anim(root: &Path, slug: &str, anim: &str, from: &Path, cols: u32, rows: u32, start: u32) -> Result<usize, String> {
    let mut img = load(from).ok_or_else(|| format!("No se pudo leer la imagen {}", from.display()))?;
    clean_alpha(&mut img);
    let (cols, rows) = (cols.max(1), rows.max(1));
    let (cw, ch) = (img.width() / cols, img.height() / rows);
    if cw == 0 || ch == 0 { return Err("La imagen es demasiado pequeña para recortarla.".into()); }
    let dir = char_dir(root, slug).join("animaciones").join(anim);
    let n = cols * rows;
    for idx in 0..n {
        save_webp(&dir.join(format!("frame-{:03}.webp", start + idx)), &crop(&img, (idx % cols) * cw, (idx / cols) * ch, cw, ch))?;
    }
    Ok(n as usize)
}

// ---- CLI the agent runs ----------------------------------------------------

pub fn agent(args: &[String]) -> i32 {
    let sub = args.first().map(String::as_str);
    let rest = &args[1.min(args.len())..];
    let (mut slug, mut from, mut project) = (None::<String>, None::<PathBuf>, std::env::current_dir().unwrap_or_default());
    let (mut cols, mut rows, mut start, mut keep_front, mut anim) = (0u32, 1u32, 0u32, false, None::<String>);
    let mut it = rest.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--project" => project = PathBuf::from(it.next().cloned().unwrap_or_default()),
            "--from" => from = Some(PathBuf::from(it.next().cloned().unwrap_or_default())),
            "--cols" => cols = it.next().and_then(|s| s.parse().ok()).unwrap_or(0),
            "--rows" => rows = it.next().and_then(|s| s.parse().ok()).unwrap_or(1),
            "--start" => start = it.next().and_then(|s| s.parse().ok()).unwrap_or(0),
            "--anim" => anim = it.next().cloned(),
            "--keep-front" => keep_front = true,
            s if slug.is_none() && !s.starts_with("--") => slug = Some(s.to_string()),
            other => { eprintln!("Argumento desconocido: {other}"); return 2; }
        }
    }
    let Some(slug) = slug else { eprintln!("Uso: lemon-2d <sheet|slice> <slug> …"); return 2 };
    match sub {
        Some("sheet") => match build_sheet(&project, &slug) {
            Ok(info) => {
                println!("Hoja montada: {} fotogramas, celda {}x{}.", info.frames, info.cell[0], info.cell[1]);
                if !info.missing.is_empty() { eprintln!("Faltan ángulos: {}", info.missing.iter().map(|g| format!("{g}°")).collect::<Vec<_>>().join(", ")); }
                0
            }
            Err(e) => { eprintln!("No se pudo montar la hoja: {e}"); 1 }
        },
        Some("slice") => {
            let Some(from) = from else { eprintln!("Uso: lemon-2d slice <slug> --from tira.png [--cols N --rows M] [--keep-front | --anim <nombre> --start <n>]"); return 2 };
            if let Some(anim) = anim {
                let cols = if cols == 0 { 8 } else { cols };
                return match slice_anim(&project, &slug, &anim, &from, cols, rows, start) {
                    Ok(n) => { println!("Recortados {n} fotogramas de «{anim}» (desde {start})."); 0 }
                    Err(e) => { eprintln!("No se pudo recortar: {e}"); 1 }
                };
            }
            let cols = if cols == 0 { if keep_front { ANGLES.len() as u32 - 1 } else { ANGLES.len() as u32 } } else { cols };
            match slice_strip(&project, &slug, &from, cols, rows, keep_front) {
                Ok(done) => { println!("Recortadas {} vistas: {}", done.len(), done.iter().map(|g| format!("{g}°")).collect::<Vec<_>>().join(", ")); 0 }
                Err(e) => { eprintln!("No se pudo recortar: {e}"); 1 }
            }
        }
        _ => { eprintln!("Uso: lemon-2d <sheet|slice> <slug> …"); 2 }
    }
}

// ---- Listing characters (for the tab) -------------------------------------

#[derive(Serialize)]
pub struct Char2D { pub slug: String, pub name: String, pub source: i64, pub built: i64, pub files: Vec<String>, pub refs: Vec<String>, pub placed: bool }

fn mtime(p: &Path) -> i64 {
    std::fs::metadata(p).and_then(|m| m.modified()).ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn rel(root: &Path, p: &Path) -> String { p.strip_prefix(root).unwrap_or(p).to_string_lossy().replace('\\', "/") }

fn walk(root: &Path, dir: &Path, out: &mut Vec<String>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() { walk(root, &p, out); } else { out.push(rel(root, &p)); }
    }
}

pub fn list(root: &Path) -> Vec<Char2D> {
    let base = root.join("personajes2d");
    let mut chars = Vec::new();
    let Ok(rd) = std::fs::read_dir(&base) else { return chars };
    for e in rd.flatten() {
        if !e.path().is_dir() { continue; }
        let slug = e.file_name().to_string_lossy().into_owned();
        if slug.starts_with('.') { continue; }
        let dir = e.path();
        let mut files = Vec::new();
        walk(&dir, &dir, &mut files);
        let name = std::fs::read_to_string(dir.join("personaje.json")).ok()
            .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
            .and_then(|v| v["personaje"].as_str().map(String::from)).unwrap_or_else(|| slug.clone());
        let built = mtime(&dir.join("laminas").join("apose-9x1.webp"));
        let source = files.iter().filter(|f| f.starts_with("individuales/")).map(|f| mtime(&dir.join(f))).max().unwrap_or(0);
        let refs: Vec<String> = files.iter().filter_map(|f| f.strip_prefix("refs/").map(String::from)).collect();
        chars.push(Char2D { slug, name, source, built, files, refs, placed: false });
    }
    chars.sort_by(|a, b| a.slug.cmp(&b.slug));
    chars
}

// ---- Tauri commands -------------------------------------------------------

#[tauri::command]
pub async fn char2d_list(root: String) -> Result<Vec<Char2D>, String> {
    Ok(list(Path::new(&root)))
}

#[tauri::command]
pub async fn char2d_sheet(root: String, slug: String) -> Result<SheetInfo, String> {
    tauri::async_runtime::spawn_blocking(move || build_sheet(Path::new(&root), &slug)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn char2d_trash(root: String, slug: String) -> Result<(), String> {
    let dir = char_dir(Path::new(&root), &slug);
    if !dir.starts_with(Path::new(&root).join("personajes2d")) { return Err("Ruta no válida".into()); }
    let trash = Path::new(&root).join(".lemon").join("papelera").join("2d");
    std::fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let _ = std::fs::rename(&dir, trash.join(format!("{}-{}", slug, mtime(&dir))));
    Ok(())
}

/// Builds the sheets and copies the character, organised, into the game: `assets/sprites/<slug>/` with
/// `individuales/`, `animaciones/`, `laminas/` and `personaje.json`. Returns the destination path.
#[tauri::command]
pub async fn char2d_place(root: String, slug: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let r = Path::new(&root);
        let _ = build_sheet(r, &slug); // refresh sheets; ignore if no angles yet
        let src = char_dir(r, &slug);
        let dest = r.join("assets").join("sprites").join(&slug);
        let _ = std::fs::remove_dir_all(&dest);
        std::fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
        for sub in ["individuales", "animaciones", "laminas"] {
            let s = src.join(sub);
            if s.is_dir() { copy_dir_clean(&s, &dest.join(sub)).map_err(|e| e.to_string())?; }
        }
        let spec = src.join("personaje.json");
        if spec.is_file() { std::fs::copy(&spec, dest.join("personaje.json")).map_err(|e| e.to_string())?; }
        Ok(format!("assets/sprites/{slug}"))
    }).await.map_err(|e| e.to_string())?
}

/// Like copy_dir but skips dotfiles/markers (.keep, .original) and temp strips — clean game assets.
fn copy_dir_clean(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let name = e.file_name();
        let n = name.to_string_lossy();
        if n.starts_with('.') || n.starts_with("strip") || n == "grid.png" { continue; }
        let (s, d) = (e.path(), to.join(&name));
        if s.is_dir() { copy_dir_clean(&s, &d)?; } else { std::fs::copy(&s, &d)?; }
    }
    Ok(())
}

#[tauri::command]
pub fn char2d_duplicate(root: String, slug: String, to: String) -> Result<(), String> {
    let (from, dest) = (char_dir(Path::new(&root), &slug), char_dir(Path::new(&root), &to));
    if dest.exists() { return Err("Ya existe".into()); }
    copy_dir(&from, &dest).map_err(|e| e.to_string())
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
