//! Project asset index for the Assets browser: category, image size, and where each asset is used.

use serde::Serialize;
use std::path::Path;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    /// Relative to the project root, with forward slashes.
    pub path: String,
    /// sprite | animation | background | tileset | ui | audio | video | font | scene | file
    pub kind: String,
    pub size: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// Scenes/resources/scripts that reference this asset via res://.
    pub used_by: Vec<String>,
}

const MAX_FILES: usize = 20_000;

fn ext(p: &str) -> String {
    p.rsplit('.').next().unwrap_or("").to_ascii_lowercase()
}

fn image_kind(rel: &str) -> &'static str {
    let l = rel.to_ascii_lowercase();
    let has = |ws: &[&str]| ws.iter().any(|w| l.contains(w));
    if has(&["background", "backgrounds", "/bg", "bg_", "fondo", "parallax", "sky"]) {
        "background"
    } else if has(&["tile"]) {
        "tileset"
    } else if has(&["ui/", "/ui", "hud", "icon", "button", "cursor", "font"]) {
        "ui"
    } else {
        "sprite"
    }
}

/// Width/height from the file header (GIF, PNG, JPEG, WebP, SVG); None when unknown.
fn dimensions(bytes: &[u8], ext: &str) -> Option<(u32, u32)> {
    let be32 = |i: usize| bytes.get(i..i + 4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]));
    let le16 = |i: usize| bytes.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as u32);
    let le24 = |i: usize| bytes.get(i..i + 3).map(|b| u32::from_le_bytes([b[0], b[1], b[2], 0]));
    match ext {
        "gif" if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") => Some((le16(6)?, le16(8)?)),
        "png" if bytes.starts_with(b"\x89PNG") => Some((be32(16)?, be32(20)?)),
        "jpg" | "jpeg" => {
            let mut i = 2;
            while i + 9 < bytes.len() {
                if bytes[i] != 0xFF { return None; }
                let m = bytes[i + 1];
                let len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
                if (0xC0..=0xCF).contains(&m) && m != 0xC4 && m != 0xC8 && m != 0xCC {
                    let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                    let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
                    return Some((w, h));
                }
                i += 2 + len;
            }
            None
        }
        "webp" if bytes.get(8..12) == Some(b"WEBP") => match bytes.get(12..16)? {
            b"VP8X" => Some((le24(24)? + 1, le24(27)? + 1)),
            b"VP8 " => Some((le16(26)? & 0x3FFF, le16(28)? & 0x3FFF)),
            b"VP8L" => {
                let b = bytes.get(21..25)?;
                let v = u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
                Some(((v & 0x3FFF) + 1, ((v >> 14) & 0x3FFF) + 1))
            }
            _ => None,
        },
        "svg" => {
            let t = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]);
            let attr = |n: &str| {
                let i = t.find(&format!(" {n}=\""))? + n.len() + 3;
                t[i..].split(|c: char| !c.is_ascii_digit() && c != '.').next()?.parse::<f32>().ok().map(|v| v as u32)
            };
            Some((attr("width")?, attr("height")?))
        }
        _ => None,
    }
}

fn walk(root: &Path, dir: &Path, out: &mut Vec<String>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        if out.len() >= MAX_FILES { return; }
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "addons" || name.ends_with(".import") { continue; }
        let p = e.path();
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() {
            walk(root, &p, out);
        } else if ft.is_file() {
            if let Ok(rel) = p.strip_prefix(root) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
}

pub fn index(root: &Path) -> Vec<Asset> {
    let mut files = Vec::new();
    walk(root, root, &mut files);
    files.sort();
    // Text resources that can reference assets, with their contents (for "used by").
    let texts: Vec<(String, String)> = files
        .iter()
        .filter(|f| matches!(ext(f).as_str(), "tscn" | "tres" | "gd"))
        .filter_map(|f| std::fs::read_to_string(root.join(f)).ok().map(|t| (f.clone(), t)))
        .collect();
    files
        .iter()
        .filter_map(|f| {
            let e = ext(f);
            let kind = match e.as_str() {
                "png" | "jpg" | "jpeg" | "webp" | "svg" | "bmp" | "gif" => image_kind(f),
                "mp4" | "webm" | "mov" | "m4v" | "ogv" => "video",
                "ogg" | "wav" | "mp3" | "m4a" | "flac" => "audio",
                "ttf" | "otf" | "woff" | "woff2" => "font",
                "tscn" => "scene",
                "tres" => {
                    let head = texts.iter().find(|(p, _)| p == f).map(|(_, t)| t.lines().next().unwrap_or("").to_string())?;
                    if head.contains("SpriteFrames") { "animation" } else { return None }
                }
                _ => {
                    let top = f.split('/').next().unwrap_or("");
                    if top.eq_ignore_ascii_case("art") || top.eq_ignore_ascii_case("assets") { "file" } else { return None }
                }
            };
            let full = root.join(f);
            let size = std::fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
            let (width, height) = if matches!(kind, "sprite" | "background" | "tileset" | "ui") {
                let head = std::fs::File::open(&full).ok().and_then(|mut fh| {
                    use std::io::Read;
                    let mut b = vec![0u8; 64 * 1024];
                    let n = fh.read(&mut b).ok()?;
                    b.truncate(n);
                    Some(b)
                });
                head.and_then(|b| dimensions(&b, &e)).map_or((None, None), |(w, h)| (Some(w), Some(h)))
            } else {
                (None, None)
            };
            let needle = format!("res://{f}\"");
            let used_by = texts.iter().filter(|(p, t)| p != f && t.contains(&needle)).map(|(p, _)| p.clone()).collect();
            Some(Asset { path: f.clone(), kind: kind.into(), size, width, height, used_by })
        })
        .collect()
}

/// Every project file (relative paths), for the command palette's `opf`.
#[tauri::command]
pub async fn project_files(root: String) -> Result<Vec<String>, String> {
    let p = std::path::PathBuf::from(&root);
    if !p.join("project.godot").is_file() {
        return Err("La carpeta no es un proyecto de Godot".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut files = Vec::new();
        walk(&p, &p, &mut files);
        files.sort();
        files
    })
    .await
    .map_err(|e| e.to_string())
}

/// The project's tests (tests/*.gd) and viewers (tools/*.gd) with their modification time
/// (ms since the epoch), for the Tests tab: newest first.
#[tauri::command]
pub fn test_scripts(root: String) -> Result<Vec<(String, u64)>, String> {
    let p = std::path::PathBuf::from(&root);
    if !p.join("project.godot").is_file() {
        return Err("La carpeta no es un proyecto de Godot".into());
    }
    let mut out = Vec::new();
    for dir in ["tests", "tools"] {
        let Ok(rd) = std::fs::read_dir(p.join(dir)) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if !name.to_lowercase().ends_with(".gd") { continue }
            let Ok(md) = e.metadata() else { continue };
            if !md.is_file() { continue }
            let ms = md.modified().ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64).unwrap_or(0);
            out.push((format!("{dir}/{name}"), ms));
        }
    }
    out.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    Ok(out)
}

/// Indexes the project's assets (images, animations, audio, fonts, scenes).
#[tauri::command]
pub async fn assets_index(root: String) -> Result<Vec<Asset>, String> {
    let p = std::path::PathBuf::from(&root);
    if !p.join("project.godot").is_file() {
        return Err("La carpeta no es un proyecto de Godot".into());
    }
    tauri::async_runtime::spawn_blocking(move || index(&p)).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    // lemon-game-studio-AC-3
    #[test]
    fn classifies_sizes_and_usages() {
        let d = std::env::temp_dir().join(format!("lemon-assets-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        for sub in ["art/characters", "art/backgrounds", "tiles", "ui", "audio", "assets", ".godot", "addons/x"] {
            std::fs::create_dir_all(d.join(sub)).unwrap();
        }
        // 1x1 PNG header is enough for the size reader (IHDR width/height).
        let png = |w: u32, h: u32| {
            let mut v = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
            v.extend(w.to_be_bytes());
            v.extend(h.to_be_bytes());
            v.extend([8, 6, 0, 0, 0]);
            v
        };
        std::fs::write(d.join("art/characters/hero.png"), png(64, 32)).unwrap();
        std::fs::write(d.join("art/backgrounds/cave.png"), png(1920, 1080)).unwrap();
        std::fs::write(d.join("tiles/ground.png"), png(256, 256)).unwrap();
        std::fs::write(d.join("ui/button.png"), png(48, 16)).unwrap();
        std::fs::write(d.join("audio/jump.ogg"), b"OggS").unwrap();
        std::fs::write(d.join("hero_frames.tres"), "[gd_resource type=\"SpriteFrames\" format=3]\n[ext_resource type=\"Texture2D\" path=\"res://art/characters/hero.png\" id=\"1\"]\n").unwrap();
        std::fs::write(d.join("main.tscn"), "[gd_scene format=3]\n[ext_resource type=\"Texture2D\" path=\"res://art/backgrounds/cave.png\" id=\"1\"]\n").unwrap();
        std::fs::write(d.join(".godot/cache.png"), png(1, 1)).unwrap();
        std::fs::write(d.join("art/characters/hero.png.import"), "x").unwrap();

        std::fs::write(d.join("art/run.GIF"), b"GIF89a\x40\x00\x20\x00").unwrap();
        std::fs::write(d.join("art/intro.mp4"), b"video").unwrap();
        std::fs::write(d.join("assets/notes.pdf"), b"%PDF").unwrap();
        std::fs::create_dir_all(d.join("scripts")).unwrap();
        std::fs::write(d.join("scripts/skip.gd"), b"extends Node").unwrap();
        let a = index(&d);
        let by = |p: &str| a.iter().find(|x| x.path == p).unwrap_or_else(|| panic!("missing {p}"));
        assert_eq!((by("art/run.GIF").width, by("art/run.GIF").height), (Some(64), Some(32)));
        assert_eq!(by("art/characters/hero.png").kind, "sprite");
        assert_eq!((by("art/characters/hero.png").width, by("art/characters/hero.png").height), (Some(64), Some(32)));
        assert_eq!(by("art/characters/hero.png").used_by, vec!["hero_frames.tres".to_string()]);
        assert_eq!(by("art/backgrounds/cave.png").kind, "background");
        assert_eq!(by("art/backgrounds/cave.png").used_by, vec!["main.tscn".to_string()]);
        assert_eq!(by("tiles/ground.png").kind, "tileset");
        assert_eq!(by("ui/button.png").kind, "ui");
        assert_eq!(by("audio/jump.ogg").kind, "audio");
        assert_eq!(by("art/intro.mp4").kind, "video");
        assert_eq!(by("assets/notes.pdf").kind, "file");
        assert!(a.iter().all(|x| x.path != "scripts/skip.gd"));
        assert_eq!(by("hero_frames.tres").kind, "animation");
        assert_eq!(by("main.tscn").kind, "scene");
        assert!(a.iter().all(|x| !x.path.starts_with(".godot") && !x.path.ends_with(".import")));
        let _ = std::fs::remove_dir_all(&d);
    }
}
