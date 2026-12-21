//! Project library: scan user-chosen folders for Godot projects and create new ones.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const MAX_DEPTH: usize = 6;
const MAX_ICON: u64 = 2 * 1024 * 1024;
const SKIP: &[&str] = &["node_modules", "target", "build", "dist", "addons"];

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GodotMeta {
    pub name: Option<String>,
    pub icon: Option<String>,
    pub version: Option<String>,
    pub main_scene: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryItem {
    pub path: String,
    pub name: String,
    pub icon: Option<String>,
    pub version: Option<String>,
    pub created: u64,
    pub modified: u64,
    pub branch: Option<String>,
}

fn unquote(v: &str) -> String {
    let v = v.trim();
    let v = v.strip_prefix('"').and_then(|x| x.strip_suffix('"')).unwrap_or(v);
    v.replace("\\\"", "\"").replace("\\\\", "\\")
}

/// Reads the keys we show from a project.godot text. Missing keys stay None.
pub fn parse_godot_project(text: &str) -> GodotMeta {
    let mut m = GodotMeta::default();
    let mut section = String::new();
    for line in text.lines() {
        let l = line.trim();
        if l.starts_with('[') && l.ends_with(']') {
            section = l[1..l.len() - 1].to_string();
            continue;
        }
        if section != "application" {
            continue;
        }
        let Some((k, v)) = l.split_once('=') else { continue };
        match k.trim() {
            "config/name" => m.name = Some(unquote(v)),
            "config/icon" => m.icon = Some(unquote(v).trim_start_matches("res://").to_string()),
            "run/main_scene" => m.main_scene = Some(unquote(v)),
            "config/features" => {
                // PackedStringArray("4.3", "Forward Plus")
                m.version = v
                    .split('"')
                    .skip(1)
                    .step_by(2)
                    .find(|s| s.chars().next().map_or(false, |c| c.is_ascii_digit()))
                    .map(str::to_string);
            }
            _ => {}
        }
    }
    m
}

fn secs(t: std::io::Result<std::time::SystemTime>) -> Option<u64> {
    t.ok()?.duration_since(UNIX_EPOCH).ok().map(|d| d.as_secs())
}

fn branch(dir: &Path) -> Option<String> {
    let head = fs::read_to_string(dir.join(".git").join("HEAD")).ok()?;
    head.trim().strip_prefix("ref: refs/heads/").map(str::to_string)
}

fn icon_data_url(dir: &Path, rel: &str) -> Option<String> {
    if rel.contains("..") {
        return None;
    }
    let p = dir.join(rel);
    if fs::metadata(&p).ok()?.len() > MAX_ICON {
        return None;
    }
    let mime = match p.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => return None,
    };
    Some(format!("data:{mime};base64,{}", STANDARD.encode(fs::read(p).ok()?)))
}

fn item(dir: &Path) -> Option<LibraryItem> {
    let file = dir.join("project.godot");
    let meta = parse_godot_project(&fs::read_to_string(&file).ok()?);
    let fm = fs::metadata(&file).ok()?;
    let modified = secs(fm.modified()).unwrap_or(0);
    Some(LibraryItem {
        path: dir.to_string_lossy().into_owned(),
        name: meta.name.unwrap_or_else(|| dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()),
        icon: meta.icon.as_deref().and_then(|i| icon_data_url(dir, i)),
        version: meta.version,
        created: secs(fs::metadata(dir).and_then(|m| m.created())).unwrap_or(modified),
        modified,
        branch: branch(dir),
    })
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<LibraryItem>) {
    if dir.join("project.godot").is_file() {
        if let Some(i) = item(dir) {
            out.push(i);
        }
        return; // a project's subfolders are not separate projects
    }
    if depth >= MAX_DEPTH {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || SKIP.contains(&name.as_str()) {
            continue;
        }
        if e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            walk(&e.path(), depth + 1, out);
        }
    }
}

fn check_root(root: &str) -> Result<PathBuf, String> {
    let p = Path::new(root).canonicalize().map_err(|_| format!("No existe: {root}"))?;
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).and_then(|h| PathBuf::from(h).canonicalize().ok());
    if p.parent().is_none() || home.as_ref() == Some(&p) {
        return Err("Elige una carpeta más concreta que la raíz o tu carpeta personal".into());
    }
    Ok(p)
}

pub fn scan(roots: &[String]) -> Result<Vec<LibraryItem>, String> {
    let mut out = Vec::new();
    for r in roots {
        walk(&check_root(r)?, 0, &mut out);
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out.dedup_by(|a, b| a.path == b.path);
    Ok(out)
}

#[tauri::command]
pub async fn library_scan(roots: Vec<String>) -> Result<Vec<LibraryItem>, String> {
    tauri::async_runtime::spawn_blocking(move || scan(&roots)).await.map_err(|e| e.to_string())?
}

fn project_files(name: &str) -> Vec<(&'static str, String)> {
    let esc = name.replace('\\', "\\\\").replace('"', "\\\"");
    vec![
        ("project.godot", format!(
            "; Engine configuration file.\nconfig_version=5\n\n[application]\n\nconfig/name=\"{esc}\"\nrun/main_scene=\"res://main.tscn\"\nconfig/features=PackedStringArray(\"4.3\", \"Forward Plus\")\nconfig/icon=\"res://icon.svg\"\n\n[rendering]\n\nrenderer/rendering_method.web=\"gl_compatibility\"\n"
        )),
        ("main.tscn", "[gd_scene format=3]\n\n[node name=\"Main\" type=\"Node2D\"]\n".into()),
        ("export_presets.cfg", "[preset.0]\n\nname=\"Web\"\nplatform=\"Web\"\nrunnable=true\nexport_path=\"\"\n\n[preset.0.options]\n\nvariant/thread_support=false\n".into()),
        ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"128\" height=\"128\"><rect width=\"128\" height=\"128\" rx=\"24\" fill=\"#000000\"/><circle cx=\"64\" cy=\"64\" r=\"34\" fill=\"#b5fa29\"/></svg>\n".into()),
        (".gitignore", ".godot/\n/android/\n*.import\nexport/\n".into()),
    ]
}

/// Creates `<parent>/<folder>` with a minimal Godot 4.3 project. Returns its path.
pub fn create(parent: &str, name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Escribe un nombre".into());
    }
    let folder: String = name.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    let dir = check_root(parent)?.join(folder);
    if dir.exists() {
        return Err("Ya existe una carpeta con ese nombre".into());
    }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for (f, body) in project_files(name) {
        fs::write(dir.join(f), body).map_err(|e| e.to_string())?;
    }
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn project_create(parent: String, name: String) -> Result<String, String> {
    create(&parent, &name)
}

#[cfg(test)]
mod tests {
    use super::*;

    // lemon-motor-redesign-AC-1
    #[test]
    fn parses_project_godot() {
        let t = "config_version=5\n[application]\nconfig/name=\"Mi Juego\"\nrun/main_scene=\"res://main.tscn\"\nconfig/features=PackedStringArray(\"4.3\", \"Forward Plus\")\nconfig/icon=\"res://art/icon.png\"\n[rendering]\nconfig/name=\"no\"\n";
        let m = parse_godot_project(t);
        assert_eq!(m.name.as_deref(), Some("Mi Juego"));
        assert_eq!(m.icon.as_deref(), Some("art/icon.png"));
        assert_eq!(m.version.as_deref(), Some("4.3"));
        assert_eq!(m.main_scene.as_deref(), Some("res://main.tscn"));
        assert_eq!(parse_godot_project("[application]\n"), GodotMeta::default());
    }

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("lemon-lib-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    // lemon-motor-redesign-AC-2
    #[test]
    fn scans_nested_and_skips() {
        let d = tmp("scan");
        for p in ["a", "x/y/b", ".hidden/c", "node_modules/d"] {
            fs::create_dir_all(d.join(p)).unwrap();
            fs::write(d.join(p).join("project.godot"), "[application]\nconfig/name=\"G\"\n").unwrap();
        }
        fs::create_dir_all(d.join("a/sub")).unwrap();
        fs::write(d.join("a/sub/project.godot"), "").unwrap();
        fs::create_dir_all(d.join("a/.git")).unwrap();
        fs::write(d.join("a/.git/HEAD"), "ref: refs/heads/main\n").unwrap();
        let r = scan(&[d.to_string_lossy().into_owned()]).unwrap();
        let paths: Vec<_> = r.iter().map(|i| i.path.clone()).collect();
        assert_eq!(paths.len(), 2, "{paths:?}");
        let a = r.iter().find(|i| std::path::Path::new(&i.path).ends_with("a")).unwrap();
        assert_eq!(a.branch.as_deref(), Some("main"));
        assert!(a.created > 0 && a.modified > 0);
        assert!(scan(&["/".into()]).is_err());
    }

    // lemon-motor-redesign-AC-4
    #[test]
    fn creates_project() {
        let d = tmp("create");
        let p = create(&d.to_string_lossy(), "Mi \"Juego\"").unwrap();
        let m = parse_godot_project(&fs::read_to_string(Path::new(&p).join("project.godot")).unwrap());
        assert_eq!(m.name.as_deref(), Some("Mi \"Juego\""));
        assert_eq!(m.version.as_deref(), Some("4.3"));
        assert!(fs::read_to_string(Path::new(&p).join("export_presets.cfg")).unwrap().contains("name=\"Web\""));
        assert!(Path::new(&p).join("main.tscn").is_file());
        assert!(create(&d.to_string_lossy(), "Mi \"Juego\"").is_err());
        let found = scan(&[d.to_string_lossy().into_owned()]).unwrap();
        assert_eq!(found.len(), 1);
        assert!(found[0].icon.as_deref().unwrap().starts_with("data:image/svg+xml"));
    }
}
