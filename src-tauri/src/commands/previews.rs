//! Agent result previews, like the Codex app: every agent turn gets a folder outside the project
//! (`<game>/.lemon/previews/<thread>/<turn>/`, a dot folder Godot and git ignore) given to the agent
//! as `$LEMON_PREVIEW`. There it leaves what it made: videos and images to look at, frame sequences
//! (Godot's Movie Maker PNGs) that become an MP4 here, and under `files/` the assets it proposes,
//! laid out as they would go in the project. The chat shows the result; "Importar" copies `files/`.

use serde::Serialize;
use std::path::{Path, PathBuf};

const VIDEO: &[&str] = &["mp4", "webm", "mov", "m4v"];
const IMAGE: &[&str] = &["png", "jpg", "jpeg", "gif", "webp"];
/// Frames per second of a frame folder without `fps.txt` (what the instructions ask Godot for).
const DEFAULT_FPS: u32 = 30;
const MAX_MEDIA: u64 = 300 * 1024 * 1024;
/// Results (videos, images, frames) are deleted after this long.
const KEEP: std::time::Duration = std::time::Duration::from_secs(3 * 24 * 3600);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewMedia {
    /// Relative to the preview folder.
    pub name: String,
    pub kind: &'static str,
    pub bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub dir: String,
    pub media: Vec<PreviewMedia>,
    /// Project-relative paths under `files/`: what "Importar" would add or replace.
    pub files: Vec<String>,
    /// Frame folders that could not become a video, with the reason.
    pub errors: Vec<String>,
}

fn safe_segment(s: &str) -> bool {
    !s.is_empty() && s.len() <= 80 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// `<root>/.lemon/previews`, with its own .gitignore so previews never end up in commits.
fn base(root: &str) -> Result<PathBuf, String> {
    let r = Path::new(root);
    if !r.join("project.godot").is_file() {
        return Err("La carpeta no es un proyecto de Godot".into());
    }
    // Only previews/: the rest of .lemon (agent.json, dev_options.json, style/…) belongs to the project.
    let dir = r.join(".lemon").join("previews");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ignore = dir.join(".gitignore");
    if !ignore.exists() {
        let _ = std::fs::write(&ignore, "*\n");
    }
    // Godot skips folders with .gdignore, so frames and proposed files never get imported.
    let gd = dir.join(".gdignore");
    if !gd.exists() {
        let _ = std::fs::write(&gd, "");
    }
    Ok(dir)
}

/// A preview folder given back by the UI: must sit inside the project's `.lemon/previews`.
fn checked(root: &str, dir: &str) -> Result<PathBuf, String> {
    let b = base(root)?.canonicalize().map_err(|e| e.to_string())?;
    let d = Path::new(dir).canonicalize().map_err(|_| "La vista previa ya no existe".to_string())?;
    if d.starts_with(&b) && d != b { Ok(d) } else { Err("Carpeta de vista previa no válida".into()) }
}

fn ext(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

/// Deletes turn folders older than KEEP (and thread folders left empty). Never touches `keep`.
fn prune(base: &Path, keep: &Path, max_age: std::time::Duration) {
    let now = std::time::SystemTime::now();
    let old = |p: &Path| std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| now.duration_since(t).ok()).is_some_and(|age| age > max_age);
    let Ok(threads) = std::fs::read_dir(base) else { return };
    for t in threads.flatten() {
        let tp = t.path();
        if !tp.is_dir() { continue }
        if let Ok(turns) = std::fs::read_dir(&tp) {
            for u in turns.flatten() {
                let up = u.path();
                if up.is_dir() && up != keep && !keep.starts_with(&up) && old(&up) {
                    let _ = std::fs::remove_dir_all(&up);
                }
            }
        }
        if std::fs::read_dir(&tp).map(|mut r| r.next().is_none()).unwrap_or(false) {
            let _ = std::fs::remove_dir(&tp);
        }
    }
}

#[tauri::command]
pub fn preview_prepare(root: String, thread: String, turn: String) -> Result<String, String> {
    if !safe_segment(&thread) || !safe_segment(&turn) {
        return Err("Identificador no válido".into());
    }
    let b = base(&root)?;
    let dir = b.join(&thread).join(&turn);
    std::fs::create_dir_all(dir.join("files")).map_err(|e| e.to_string())?;
    // Housekeeping off the agent's path: old results go after 3 days.
    let keep = dir.clone();
    std::thread::spawn(move || prune(&b, &keep, KEEP));
    Ok(dir.to_string_lossy().into_owned())
}

/// PNG frames of a folder, in order (Godot names them `<base>00000000.png`…).
fn frame_pngs(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|r| r.flatten().map(|e| e.path()).filter(|p| p.is_file() && ext(p) == "png").collect())
        .unwrap_or_default();
    v.sort();
    v
}

fn walk_files(base: &Path, dir: &Path, out: &mut Vec<String>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            walk_files(base, &p, out);
        } else if let Ok(rel) = p.strip_prefix(base) {
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
}

/// Turns frame folders into MP4s and lists what the agent left. Called when its turn ends.
fn collect(dir: &Path) -> Preview {
    let mut errors = Vec::new();
    // Frame folders (any subfolder but files/ with 2+ PNGs) → <name>.mp4, once.
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            if !p.is_dir() || name == "files" { continue }
            let out = dir.join(format!("{name}.mp4"));
            if out.exists() { continue }
            let frames = frame_pngs(&p);
            if frames.len() < 2 { continue }
            let fps = std::fs::read_to_string(p.join("fps.txt")).ok().and_then(|s| s.trim().parse::<u32>().ok()).filter(|f| (1..=120).contains(f)).unwrap_or(DEFAULT_FPS);
            if let Err(err) = super::recording::encode_mp4(&frames, fps, &out) {
                let _ = std::fs::remove_file(&out);
                errors.push(format!("{name}: {err}"));
            }
        }
    }
    let mut media = Vec::new();
    if let Ok(rd) = std::fs::read_dir(dir) {
        let mut entries: Vec<_> = rd.flatten().map(|e| e.path()).filter(|p| p.is_file()).collect();
        entries.sort();
        for p in entries {
            let x = ext(&p);
            let kind = if VIDEO.contains(&x.as_str()) { "video" } else if IMAGE.contains(&x.as_str()) { "image" } else { continue };
            let bytes = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            if bytes == 0 { continue }
            media.push(PreviewMedia { name: p.file_name().unwrap().to_string_lossy().into_owned(), kind, bytes });
        }
    }
    // Videos first: they are what you came to see.
    media.sort_by_key(|m| (m.kind != "video", m.name.clone()));
    let mut files = Vec::new();
    let f = dir.join("files");
    walk_files(&f, &f, &mut files);
    files.sort();
    Preview { dir: dir.to_string_lossy().into_owned(), media, files, errors }
}

#[tauri::command]
pub async fn preview_collect(root: String, dir: String) -> Result<Preview, String> {
    let d = checked(&root, &dir)?;
    tauri::async_runtime::spawn_blocking(move || collect(&d)).await.map_err(|e| e.to_string())
}

/// One preview file as raw bytes (videos can be far bigger than the text/base64 readers allow).
#[tauri::command]
pub fn preview_read(root: String, dir: String, name: String) -> Result<tauri::ipc::Response, String> {
    let d = checked(&root, &dir)?;
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("Nombre no válido".into());
    }
    let p = d.join(&name);
    let md = std::fs::metadata(&p).map_err(|_| format!("No existe: {name}"))?;
    if !md.is_file() || md.len() > MAX_MEDIA {
        return Err("No es un archivo o es demasiado grande".into());
    }
    Ok(tauri::ipc::Response::new(std::fs::read(&p).map_err(|e| e.to_string())?))
}

/// Copies `files/` into the project (same relative paths), replacing what is there. Returns the paths.
#[tauri::command]
pub fn preview_import(root: String, dir: String) -> Result<Vec<String>, String> {
    let d = checked(&root, &dir)?;
    let src = d.join("files");
    let mut files = Vec::new();
    walk_files(&src, &src, &mut files);
    let project = Path::new(&root);
    for rel in &files {
        if rel.split('/').any(|c| c == ".." || c.eq_ignore_ascii_case(".git") || c.eq_ignore_ascii_case(".godot")) {
            return Err(format!("Ruta no válida: {rel}"));
        }
        let to = project.join(rel);
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::copy(src.join(rel), &to).map_err(|e| format!("{rel}: {e}"))?;
    }
    Ok(files)
}

/// Opens the preview folder in the OS file manager.
#[tauri::command]
pub fn preview_reveal(root: String, dir: String) -> Result<(), String> {
    let d = checked(&root, &dir)?;
    let opener = if cfg!(windows) { "explorer" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    crate::process::command(opener).arg(&d).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Opens the open project's folder in Finder / Explorer (left sidebar button).
#[tauri::command]
pub fn project_reveal(root: String) -> Result<(), String> {
    let d = std::path::Path::new(&root);
    if !d.is_dir() {
        return Err("La carpeta del proyecto no existe".into());
    }
    let opener = if cfg!(windows) { "explorer" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    crate::process::command(opener).arg(d).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prune_removes_only_old_turns() {
        let tmp = tempfile::tempdir().unwrap();
        let b = tmp.path();
        let cur = b.join("t1").join("now");
        std::fs::create_dir_all(&cur).unwrap();
        std::fs::create_dir_all(b.join("t2").join("old")).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(30));
        std::fs::create_dir_all(b.join("t1").join("fresh")).unwrap();
        prune(b, &cur, std::time::Duration::from_millis(15));
        assert!(cur.exists());
        assert!(b.join("t1").join("fresh").exists());
        assert!(!b.join("t2").exists());
    }

    #[test]
    fn segments_are_plain_ids() {
        assert!(safe_segment("abc-123_x"));
        assert!(!safe_segment("../x"));
        assert!(!safe_segment(""));
        assert!(!safe_segment("a/b"));
    }
}

