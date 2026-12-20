//! Root-confined workspace file commands. Every path goes through [`resolve`].
use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Component, Path, PathBuf};

const SKIP_DIRS: [&str; 4] = [".git", ".godot", ".import", "node_modules"];
const MAX_TEXT: u64 = 2 * 1024 * 1024;
const MAX_BIN: u64 = 10 * 1024 * 1024;

#[derive(Deserialize, Clone)]
pub struct Roots {
    pub game: Option<String>,
    pub studio: Option<String>,
}

#[derive(Serialize)]
pub struct Entry {
    name: String,
    path: String,
    dir: bool,
    size: u64,
}

#[derive(Serialize)]
pub struct ReadResult {
    text: String,
    version: String,
}

#[derive(Serialize)]
pub struct Hit {
    path: String,
    line: u32,
    text: String,
}

/// Splits `@studio/..` from the rest; returns (is_studio, normalized relative path).
fn split(path: &str) -> (bool, String) {
    let p = path.trim().replace('\\', "/");
    if p == "@studio" {
        return (true, String::new());
    }
    match p.strip_prefix("@studio/") {
        Some(rest) => (true, rest.trim_matches('/').to_string()),
        None => (false, p.trim_matches('/').to_string()),
    }
}

fn prefix(studio: bool) -> &'static str {
    if studio { "@studio/" } else { "" }
}

fn join_rel(a: &str, b: &str) -> String {
    if a.is_empty() { b.to_string() } else { format!("{a}/{b}") }
}

pub(crate) fn resolve(roots: &Roots, path: &str) -> Result<PathBuf, String> {
    let (studio, rel) = split(path);
    let base = if studio {
        roots.studio.as_deref().filter(|s| !s.is_empty()).ok_or("No hay repositorio de estudio configurado")?
    } else {
        roots.game.as_deref().filter(|s| !s.is_empty()).ok_or("No hay proyecto abierto")?
    };
    if path.trim().replace('\\', "/").starts_with('/') || rel.contains(':') {
        return Err("Ruta no permitida: usa rutas relativas al proyecto".into());
    }
    let relp = Path::new(&rel);
    for c in relp.components() {
        match c {
            Component::Normal(_) | Component::CurDir => {}
            _ => return Err("Ruta no permitida: usa rutas relativas al proyecto sin «..»".into()),
        }
    }
    let base = Path::new(base).canonicalize().map_err(|e| format!("Raíz no accesible: {e}"))?;
    let target = if rel.is_empty() { base.clone() } else { base.join(relp) };
    // Canonicalize the nearest existing ancestor (symlink escape check).
    let mut probe: &Path = &target;
    let real = loop {
        match probe.canonicalize() {
            Ok(c) => break c,
            Err(_) => match probe.parent() {
                Some(p) if p.starts_with(&base) => probe = p,
                _ => return Err("Ruta fuera del proyecto".into()),
            },
        }
    };
    if !real.starts_with(&base) {
        return Err("Ruta fuera del proyecto".into());
    }
    // Existing target: return its canonical form.
    Ok(if target.exists() { target.canonicalize().map_err(|e| e.to_string())? } else { target })
}

fn resolve_write(roots: &Roots, path: &str) -> Result<PathBuf, String> {
    let (_, rel) = split(path);
    if rel.split('/').any(|c| c.eq_ignore_ascii_case(".git")) {
        return Err("No se puede modificar .git".into());
    }
    resolve(roots, path)
}

fn is_base(roots: &Roots, path: &str, target: &Path) -> bool {
    let (studio, _) = split(path);
    let base = if studio { &roots.studio } else { &roots.game };
    base.as_deref().and_then(|b| Path::new(b).canonicalize().ok()).is_some_and(|b| b == target)
}

pub(crate) fn version(bytes: &[u8]) -> String {
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    format!("{:016x}", h.finish())
}

fn check_version(target: &Path, expect: &Option<String>) -> Result<(), String> {
    match expect {
        None => Ok(()),
        Some(v) if v.is_empty() => {
            if target.exists() { Err("El archivo ya existe".into()) } else { Ok(()) }
        }
        Some(v) => {
            let cur = std::fs::read(target).map_err(|_| "El archivo no existe".to_string())?;
            if &version(&cur) == v {
                Ok(())
            } else {
                Err("El archivo cambió desde tu última lectura; vuelve a leerlo".into())
            }
        }
    }
}

fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut name = target.file_name().ok_or("Ruta no válida")?.to_os_string();
    name.push(".lemon-tmp");
    let tmp = target.with_file_name(name);
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, target).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

fn is_binary(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(8192)].contains(&0)
}

#[tauri::command(async)]
pub fn fs_list(roots: Roots, path: String) -> Result<Vec<Entry>, String> {
    let dir = resolve(&roots, &path)?;
    let (studio, rel) = split(&path);
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let e = e.map_err(|e| e.to_string())?;
        let name = e.file_name().to_string_lossy().into_owned();
        let md = e.metadata().map_err(|e| e.to_string())?;
        out.push(Entry { path: format!("{}{}", prefix(studio), join_rel(&rel, &name)), name, dir: md.is_dir(), size: md.len() });
    }
    out.sort_by(|a, b| b.dir.cmp(&a.dir).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(out)
}

/// Recursive file walk (sorted per directory), skipping SKIP_DIRS. `f` returns false to stop.
fn walk(dir: &Path, rel: &str, f: &mut dyn FnMut(&Path, String) -> bool) -> bool {
    let Ok(rd) = std::fs::read_dir(dir) else { return true };
    let mut ents: Vec<_> = rd.flatten().collect();
    ents.sort_by_key(|e| e.file_name());
    for e in ents {
        let name = e.file_name().to_string_lossy().into_owned();
        let Ok(ft) = e.file_type() else { continue };
        let r = join_rel(rel, &name);
        if ft.is_dir() {
            if SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            if !walk(&e.path(), &r, f) {
                return false;
            }
        } else if ft.is_file() && !f(&e.path(), r) {
            return false;
        }
    }
    true
}

#[tauri::command(async)]
pub fn fs_tree(roots: Roots, path: String, max: usize) -> Result<Vec<String>, String> {
    let dir = resolve(&roots, &path)?;
    let (studio, rel) = split(&path);
    let mut out = Vec::new();
    walk(&dir, &rel, &mut |_, r| {
        out.push(format!("{}{}", prefix(studio), r));
        out.len() < max
    });
    Ok(out)
}

#[tauri::command(async)]
pub fn fs_read(roots: Roots, path: String) -> Result<ReadResult, String> {
    let t = resolve(&roots, &path)?;
    let md = std::fs::metadata(&t).map_err(|_| format!("No existe: {path}"))?;
    if !md.is_file() {
        return Err("No es un archivo".into());
    }
    if md.len() > MAX_TEXT {
        return Err("Archivo demasiado grande (máx. 2 MB)".into());
    }
    let bytes = std::fs::read(&t).map_err(|e| e.to_string())?;
    let version = version(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| "El archivo no es texto UTF-8".to_string())?;
    Ok(ReadResult { text, version })
}

#[tauri::command]
pub fn fs_write(roots: Roots, path: String, text: String, expect_version: Option<String>) -> Result<String, String> {
    let t = resolve_write(&roots, &path)?;
    if is_base(&roots, &path, &t) {
        return Err("Ruta no válida".into());
    }
    check_version(&t, &expect_version)?;
    write_atomic(&t, text.as_bytes())?;
    Ok(version(text.as_bytes()))
}

#[tauri::command]
pub fn fs_edit(roots: Roots, path: String, old: String, new: String, replace_all: bool, expect_version: Option<String>) -> Result<String, String> {
    let t = resolve_write(&roots, &path)?;
    check_version(&t, &expect_version)?;
    let bytes = std::fs::read(&t).map_err(|_| format!("No existe: {path}"))?;
    let text = String::from_utf8(bytes).map_err(|_| "El archivo no es texto UTF-8".to_string())?;
    let n = if old.is_empty() { 0 } else { text.matches(old.as_str()).count() };
    if n == 0 {
        return Err("No se encontró el texto".into());
    }
    if n > 1 && !replace_all {
        return Err(format!("El texto aparece {n} veces; añade contexto o usa replace_all"));
    }
    let out = text.replace(old.as_str(), &new);
    write_atomic(&t, out.as_bytes())?;
    Ok(version(out.as_bytes()))
}

fn save_copy(source: &Path, dest: &Path) -> Result<(), String> {
    let original = source.canonicalize().map_err(|e| e.to_string())?;
    if dest.canonicalize().is_ok_and(|p| p == original) {
        return Err("Elige otro nombre o carpeta para la copia".into());
    }
    let mut input = std::fs::File::open(source).map_err(|e| e.to_string())?;
    let mut tmp = tempfile::NamedTempFile::new_in(dest.parent().ok_or("Destino inválido")?)
        .map_err(|e| e.to_string())?;
    std::io::copy(&mut input, &mut tmp).map_err(|e| e.to_string())?;
    tmp.persist(dest).map_err(|e| e.to_string())?;
    Ok(())
}

#[test]
fn export_binary_outside_project() {
    let project = tempfile::tempdir().unwrap();
    let external = tempfile::tempdir().unwrap();
    let source = project.path().join("imagen.png");
    let dest = external.path().join("copia.png");
    let data = [0, 255, 13, 10];
    std::fs::write(&source, data).unwrap();
    assert!(save_copy(&source, &source).is_err());
    save_copy(&source, &dest).unwrap();
    assert_eq!(std::fs::read(dest).unwrap(), data);
    assert_eq!(std::fs::read(source).unwrap(), data);
}

#[tauri::command]
pub async fn fs_save_copy(app: tauri::AppHandle, roots: Roots, path: String) -> Result<Option<String>, String> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    let source = resolve(&roots, &path)?;
    if !source.is_file() {
        return Err("Selecciona un archivo del proyecto".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let name = source.file_name().ok_or("Archivo inválido")?.to_string_lossy();
        let mut dialog = app.dialog().file().set_file_name(name.into_owned());
        if let Ok(desktop) = app.path().desktop_dir() {
            dialog = dialog.set_directory(desktop);
        }
        let Some(file) = dialog.blocking_save_file() else { return Ok(None) };
        let dest = file.into_path().map_err(|e| e.to_string())?;
        save_copy(&source, &dest)?;
        Ok(Some(dest.to_string_lossy().into_owned()))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn fs_trash_file(roots: Roots, path: String) -> Result<(), String> {
    let target = resolve_write(&roots, &path)?;
    let base = Path::new(roots.game.as_deref().ok_or("Sin proyecto")?)
        .canonicalize().map_err(|e| e.to_string())?;
    let rel = target.strip_prefix(&base).map_err(|_| "Fuera del proyecto")?;
    if !target.is_file() || base.join(&path) != target ||
        rel.components().any(|c| matches!(c.as_os_str().to_string_lossy().to_lowercase().as_str(), ".git" | ".godot" | "project.godot")) {
        return Err("Selecciona un archivo del proyecto que no sea un enlace ni un archivo protegido".into());
    }
    trash::delete(&target).map_err(|e| format!("No se pudo mover a la papelera: {e}"))
}

#[tauri::command]
pub fn fs_delete(roots: Roots, path: String, expect_version: Option<String>) -> Result<(), String> {
    let t = resolve_write(&roots, &path)?;
    if is_base(&roots, &path, &t) {
        return Err("No se puede borrar la raíz".into());
    }
    let md = std::fs::metadata(&t).map_err(|_| format!("No existe: {path}"))?;
    if md.is_dir() {
        std::fs::remove_dir(&t).map_err(|_| "La carpeta no está vacía".to_string())
    } else {
        check_version(&t, &expect_version)?;
        std::fs::remove_file(&t).map_err(|e| e.to_string())
    }
}

#[tauri::command(async)]
pub fn fs_search(roots: Roots, path: String, query: String, max: usize) -> Result<Vec<Hit>, String> {
    let dir = resolve(&roots, &path)?;
    let (studio, rel) = split(&path);
    let q = query.to_lowercase();
    if q.is_empty() {
        return Err("Consulta vacía".into());
    }
    let mut hits = Vec::new();
    walk(&dir, &rel, &mut |p, r| {
        let Ok(md) = std::fs::metadata(p) else { return true };
        if md.len() > MAX_TEXT {
            return true;
        }
        let Ok(bytes) = std::fs::read(p) else { return true };
        if is_binary(&bytes) {
            return true;
        }
        let text = String::from_utf8_lossy(&bytes);
        for (i, l) in text.lines().enumerate() {
            if l.to_lowercase().contains(&q) {
                hits.push(Hit { path: format!("{}{}", prefix(studio), r), line: i as u32 + 1, text: l.chars().take(300).collect() });
                if hits.len() >= max {
                    return false;
                }
            }
        }
        true
    });
    Ok(hits)
}

#[tauri::command(async)]
pub fn fs_read_base64(roots: Roots, path: String) -> Result<String, String> {
    use base64::Engine;
    let t = resolve(&roots, &path)?;
    let md = std::fs::metadata(&t).map_err(|_| format!("No existe: {path}"))?;
    if !md.is_file() || md.len() > MAX_BIN {
        return Err("No es un archivo o supera 10 MB".into());
    }
    Ok(base64::engine::general_purpose::STANDARD.encode(std::fs::read(&t).map_err(|e| e.to_string())?))
}

#[tauri::command]
pub fn fs_write_base64(roots: Roots, path: String, b64: String, expect_version: Option<String>) -> Result<String, String> {
    use base64::Engine;
    let t = resolve_write(&roots, &path)?;
    if is_base(&roots, &path, &t) {
        return Err("Ruta no válida".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim()).map_err(|e| format!("base64 no válido: {e}"))?;
    if bytes.len() as u64 > MAX_BIN {
        return Err("Archivo demasiado grande (máx. 10 MB)".into());
    }
    check_version(&t, &expect_version)?;
    write_atomic(&t, &bytes)?;
    Ok(version(&bytes))
}

#[tauri::command]
pub fn project_is_godot(root: String) -> bool {
    Path::new(&root).join("project.godot").is_file()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("lemon-fs-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }
    fn roots(g: &Path, s: Option<&Path>) -> Roots {
        Roots { game: Some(g.to_string_lossy().into()), studio: s.map(|p| p.to_string_lossy().into()) }
    }

    // lemon-motor-app-AC-confine lemon-motor-app-AC-4
    #[test]
    fn rejects_escapes() {
        let g = tmp("esc");
        let r = roots(&g, None);
        assert!(resolve(&r, "../x").is_err());
        assert!(resolve(&r, "a/../b").is_err());
        assert!(resolve(&r, "/etc/passwd").is_err());
        assert!(resolve(&r, "a\\..\\b").is_err());
        assert!(resolve(&r, "scenes/player.gd").is_ok());
        assert_eq!(resolve(&r, "").unwrap(), g);
    }

    // lemon-motor-app-AC-confine lemon-motor-app-AC-4
    #[test]
    fn studio_prefix_and_missing_roots() {
        let g = tmp("g1");
        let s = tmp("s1");
        let r = roots(&g, Some(&s));
        assert_eq!(resolve(&r, "@studio/x/y.md").unwrap(), s.join("x/y.md"));
        assert_eq!(resolve(&r, "@studio").unwrap(), s);
        assert!(resolve(&roots(&g, None), "@studio/x").is_err());
        assert!(resolve(&Roots { game: None, studio: None }, "a").is_err());
    }

    // lemon-motor-app-AC-confine lemon-motor-app-AC-4
    #[cfg(unix)]
    #[test]
    fn rejects_symlink_escape() {
        let g = tmp("sym");
        let out = tmp("sym-out");
        std::os::unix::fs::symlink(&out, g.join("link")).unwrap();
        let r = roots(&g, None);
        assert!(resolve(&r, "link").is_err());
        assert!(resolve(&r, "link/new.txt").is_err());
        assert!(fs_write(r, "link/new.txt".into(), "x".into(), None).is_err());
        assert!(!out.join("new.txt").exists());
    }

    // lemon-motor-app-AC-confine lemon-motor-app-AC-4
    #[test]
    fn write_versions_and_git_refused() {
        let g = tmp("wr");
        let r = roots(&g, None);
        let v1 = fs_write(r.clone(), "a/b.txt".into(), "one".into(), Some("".into())).unwrap();
        assert!(fs_write(r.clone(), "a/b.txt".into(), "x".into(), Some("".into())).is_err());
        assert!(fs_write(r.clone(), "a/b.txt".into(), "x".into(), Some("deadbeef".into())).is_err());
        let v2 = fs_write(r.clone(), "a/b.txt".into(), "two".into(), Some(v1.clone())).unwrap();
        assert_ne!(v1, v2);
        let rd = fs_read(r.clone(), "a/b.txt".into()).unwrap();
        assert_eq!((rd.text.as_str(), rd.version.as_str()), ("two", v2.as_str()));
        assert!(fs_write(r.clone(), ".git/config".into(), "x".into(), None).is_err());
        assert!(fs_write(r.clone(), "sub/.git/hooks/x".into(), "x".into(), None).is_err());
        assert!(fs_delete(r.clone(), ".git".into(), None).is_err());
        assert!(fs_write(r.clone(), ".GIT/config".into(), "x".into(), None).is_err());
        assert!(fs_write(r.clone(), "sub/.Git/x".into(), "x".into(), None).is_err());
        assert!(fs_delete(r.clone(), ".Git/x".into(), None).is_err());
        assert!(!g.join("a/b.txt.lemon-tmp").exists());
    }

    // lemon-motor-app-AC-confine lemon-motor-app-AC-4
    #[test]
    fn edit_occurrences() {
        let g = tmp("ed");
        let r = roots(&g, None);
        fs_write(r.clone(), "f.txt".into(), "aa bb aa".into(), None).unwrap();
        assert!(fs_edit(r.clone(), "f.txt".into(), "cc".into(), "x".into(), false, None).unwrap_err().contains("No se encontró"));
        assert!(fs_edit(r.clone(), "f.txt".into(), "aa".into(), "x".into(), false, None).unwrap_err().contains("2 veces"));
        fs_edit(r.clone(), "f.txt".into(), "bb".into(), "yy".into(), false, None).unwrap();
        fs_edit(r.clone(), "f.txt".into(), "aa".into(), "z".into(), true, None).unwrap();
        assert_eq!(fs::read_to_string(g.join("f.txt")).unwrap(), "z yy z");
    }

    // lemon-motor-app-AC-confine lemon-motor-app-AC-4
    #[test]
    fn trash_protects_project_and_internal_files() {
        let g = tempfile::tempdir().unwrap();
        let r = roots(g.path(), None);
        for path in ["project.godot", ".git/config", ".godot/uid_cache.bin"] {
            let file = g.path().join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(&file, "keep").unwrap();
            assert!(fs_trash_file(r.clone(), path.into()).is_err());
            assert!(file.is_file());
        }
        assert!(fs_trash_file(r, "".into()).is_err());
    }

    #[test]
    fn delete_rules() {
        let g = tmp("del");
        let r = roots(&g, None);
        assert!(fs_delete(r.clone(), "".into(), None).is_err());
        fs::create_dir_all(g.join("d/e")).unwrap();
        fs::write(g.join("d/f.txt"), "x").unwrap();
        assert!(fs_delete(r.clone(), "d".into(), None).is_err());
        fs_delete(r.clone(), "d/f.txt".into(), None).unwrap();
        fs_delete(r.clone(), "d/e".into(), None).unwrap();
        fs_delete(r.clone(), "d".into(), None).unwrap();
        assert!(!g.join("d").exists());
    }

    // lemon-motor-app-AC-confine lemon-motor-app-AC-4
    #[test]
    fn list_tree_search_skip_dirs() {
        let g = tmp("ls");
        let r = roots(&g, None);
        fs::create_dir_all(g.join(".git")).unwrap();
        fs::create_dir_all(g.join("src")).unwrap();
        fs::write(g.join(".git/HEAD"), "needle").unwrap();
        fs::write(g.join("src/a.gd"), "line1\nA Needle here").unwrap();
        fs::write(g.join("bin.dat"), b"needle\0bin").unwrap();
        let tree = fs_tree(r.clone(), "".into(), 100).unwrap();
        assert_eq!(tree, vec!["bin.dat".to_string(), "src/a.gd".to_string()]);
        let hits = fs_search(r.clone(), "".into(), "needle".into(), 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!((hits[0].path.as_str(), hits[0].line), ("src/a.gd", 2));
        let l = fs_list(r, "".into()).unwrap();
        assert!(l.iter().any(|e| e.name == "src" && e.dir));
    }

    // lemon-motor-app-AC-confine lemon-motor-app-AC-4
    #[test]
    fn base64_roundtrip_and_godot_detect() {
        let g = tmp("b64");
        let r = roots(&g, None);
        use base64::Engine;
        let b = base64::engine::general_purpose::STANDARD.encode([1u8, 2, 3, 0]);
        fs_write_base64(r.clone(), "x.png".into(), b.clone(), Some("".into())).unwrap();
        assert_eq!(fs_read_base64(r, "x.png".into()).unwrap(), b);
        assert!(!project_is_godot(g.to_string_lossy().into()));
        fs::write(g.join("project.godot"), "").unwrap();
        assert!(project_is_godot(g.to_string_lossy().into()));
    }
}
