//! Blender as an invisible 3D engine: finding it, unpacking the lemon3d library and running a model
//! script headless. Used by the 3D tab (commands/blender.rs) and by the agents (`"$LEMON_TOOLS" lemon-3d …`).
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const VERSION: &str = "5.2.6";
/// Oldest Blender the library supports (OpenVDB meshing, slotted actions).
const MIN: (u32, u32) = (4, 5);
/// Environment variable with the Blender the studio uses, for agent processes.
pub const ENV: &str = "BLENDER";
pub const CMD: &str = "lemon-3d";

macro_rules! lib_files {
    ($($f:literal),* $(,)?) => { &[$(($f, include_str!(concat!("../resources/lemon3d/", $f)))),*] };
}
const LIB: &[(&str, &str)] = lib_files!["__init__.py", "core.py", "mat.py", "clay.py", "shapes.py", "character.py", "adopt.py", "head.py", "cloth.py", "outfit.py", "anim.py", "render.py", "check.py", "export.py", "base.py", "cli.py", "GUIDE.md", "place.gd", "lemon_toon.gdshader"];

/// The Blender in use by this app process, handed to the agents it starts.
static CURRENT: Mutex<Option<PathBuf>> = Mutex::new(None);

pub fn set_current(p: Option<PathBuf>) {
    *CURRENT.lock().unwrap_or_else(|e| e.into_inner()) = p;
}

pub fn current() -> Option<PathBuf> {
    CURRENT.lock().unwrap_or_else(|e| e.into_inner()).clone().filter(|p| p.is_file())
}

pub fn guide() -> &'static str {
    LIB.iter().find(|(n, _)| *n == "GUIDE.md").map(|(_, t)| *t).unwrap_or("")
}

/// Executable inside an unpacked/installed Blender folder.
pub fn binary_in(dir: &Path) -> Option<PathBuf> {
    let direct = if cfg!(target_os = "macos") { dir.join("Blender.app/Contents/MacOS/Blender") } else { dir.join("blender.exe") };
    if direct.is_file() {
        return Some(direct);
    }
    // Windows zips have one top folder (blender-5.2.6-windows-x64/).
    std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path().join("blender.exe")).find(|p| p.is_file())
}

/// "Blender 5.2.6 LTS" → (5, 2).
pub fn parse_version(out: &str) -> Option<(u32, u32)> {
    let v = out.lines().find_map(|l| l.trim().strip_prefix("Blender "))?;
    let mut n = v.split(|c: char| !c.is_ascii_digit()).filter(|s| !s.is_empty()).map(|s| s.parse::<u32>());
    Some((n.next()?.ok()?, n.next()?.ok()?))
}

pub fn supported(v: (u32, u32)) -> bool {
    v >= MIN
}

/// Blender's version line if `bin` is a usable Blender.
pub fn probe(bin: &Path) -> Result<String, String> {
    let out = crate::process::command(bin).arg("--version").stdin(Stdio::null()).output().map_err(|e| format!("No se pudo ejecutar Blender: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    match parse_version(&text) {
        Some(v) if supported(v) => Ok(text.lines().find(|l| l.trim().starts_with("Blender ")).unwrap_or("").trim().trim_start_matches("Blender ").to_string()),
        Some(v) => Err(format!("Se necesita Blender {}.{} o superior (tienes {}.{})", MIN.0, MIN.1, v.0, v.1)),
        None => Err("Ese programa no parece Blender".into()),
    }
}

/// Blenders the user may already have, newest first.
pub fn system_candidates() -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "macos")]
    {
        v.push("/Applications/Blender.app/Contents/MacOS/Blender".into());
        if let Some(h) = std::env::var_os("HOME") {
            v.push(PathBuf::from(h).join("Applications/Blender.app/Contents/MacOS/Blender"));
        }
    }
    #[cfg(windows)]
    if let Some(pf) = std::env::var_os("ProgramFiles") {
        if let Ok(rd) = std::fs::read_dir(PathBuf::from(pf).join("Blender Foundation")) {
            let mut dirs: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
            dirs.sort();
            v.extend(dirs.into_iter().rev().map(|d| d.join("blender.exe")));
        }
    }
    v.retain(|p| p.is_file());
    v
}

/// Writes the bundled library into `base/lemon3d` when missing or changed; returns `cli.py`.
pub fn unpack_library(base: &Path) -> Result<PathBuf, String> {
    let dir = base.join("lemon3d");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for (name, text) in LIB {
        let p = dir.join(name);
        if std::fs::read_to_string(&p).ok().as_deref() != Some(*text) {
            // Another Blender may be importing it right now: swap the whole file in.
            let tmp = dir.join(format!("{name}.{}.tmp", std::process::id()));
            std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, &p)).map_err(|e| e.to_string())?;
        }
    }
    Ok(dir.join("cli.py"))
}

/// Model folder names: they become paths and Godot resource names.
pub fn valid_slug(s: &str) -> bool {
    !s.is_empty() && s.len() <= 48 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-') && !s.starts_with('-')
}

/// Where a model's generated files live (cache, not part of the game).
pub fn out_dir(project: &Path, slug: &str) -> PathBuf {
    project.join(".lemon").join("3d").join(slug)
}

pub fn args(cli: &Path, project: &Path, cmd: &str, slug: &str, extra: &[String]) -> Vec<String> {
    let s = |p: &Path| p.to_string_lossy().into_owned();
    let mut v: Vec<String> = ["--background", "--factory-startup", "--python-exit-code", "3", "--python"].map(String::from).to_vec();
    v.extend([s(cli), "--".into(), cmd.into(), slug.into()]);
    v.extend(extra.iter().cloned());
    // Last, so nothing in `extra` can point the output somewhere else.
    v.extend(["--project".into(), s(project), "--out".into(), s(&out_dir(project, slug))]);
    v
}

/// One line of Blender output: the final result, a progress step, or noise.
#[derive(Debug, PartialEq)]
pub enum Line<'a> {
    Result(&'a str),
    Step(&'a str),
    Other(&'a str),
}

pub fn classify(l: &str) -> Line<'_> {
    if let Some(r) = l.strip_prefix("L3D ") {
        Line::Result(r)
    } else if let Some(s) = l.strip_prefix("L3P ") {
        Line::Step(s)
    } else {
        Line::Other(l)
    }
}

/// Lets another thread stop a running Blender.
#[derive(Clone, Default)]
pub struct Killer(Arc<Mutex<(Option<u32>, bool)>>);

impl Killer {
    pub fn kill(&self) {
        let mut g = self.0.lock().unwrap();
        g.1 = true;
        if let Some(pid) = g.0 {
            kill_pid(pid);
        }
    }
    fn killed(&self) -> bool {
        self.0.lock().unwrap().1
    }
}

fn kill_pid(pid: u32) {
    #[cfg(unix)]
    let _ = crate::process::command("kill").args(["-KILL", &format!("-{pid}")]).output();
    #[cfg(windows)]
    let _ = crate::process::command("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).output();
}

/// Runs one order (build, check, sheet, render) and returns lemon3d's JSON result. Blocking.
#[allow(clippy::too_many_arguments)]
pub fn run(bin: &Path, lib_base: &Path, project: &Path, cmd: &str, slug: &str, extra: &[String], timeout: Duration, killer: &Killer, step: &dyn Fn(&str)) -> Result<String, String> {
    if !valid_slug(slug) {
        return Err(format!("Nombre de modelo no válido: '{slug}' (minúsculas, números, - y _)"));
    }
    if !project.join("project.godot").is_file() {
        return Err("La carpeta no es un proyecto de Godot".into());
    }
    let cli = unpack_library(lib_base)?;
    // Sources and reference pictures are not game assets: Godot must not import them.
    let ignore = project.join("models3d/.gdignore");
    if project.join("models3d").is_dir() && !ignore.exists() {
        let _ = std::fs::write(ignore, "");
    }
    let mut c = crate::process::command(bin);
    c.args(args(&cli, project, cmd, slug, extra)).current_dir(project).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    c.env("PYTHONIOENCODING", "utf-8").env("PYTHONUTF8", "1");
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        c.process_group(0);
    }
    let mut child = c.spawn().map_err(|e| format!("No se pudo iniciar Blender: {e}"))?;
    let pid = child.id();
    {
        let mut g = killer.0.lock().unwrap();
        g.0 = Some(pid);
        if g.1 {
            kill_pid(pid);
        }
    }
    // Watchdog: a model with an endless loop must not hang the studio or the agent.
    let done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let late = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (d2, l2) = (done.clone(), late.clone());
    let watch = std::thread::spawn(move || {
        let end = Instant::now() + timeout;
        while !d2.load(std::sync::atomic::Ordering::Relaxed) {
            if Instant::now() > end {
                l2.store(true, std::sync::atomic::Ordering::Relaxed);
                kill_pid(pid);
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    });
    let stderr = child.stderr.take();
    let err = std::thread::spawn(move || tail(stderr));
    let (mut result, mut other) = (None, Vec::<String>::new());
    if let Some(out) = child.stdout.take() {
        for l in BufReader::new(out).split(b'\n').map_while(Result::ok) {
            let l = String::from_utf8_lossy(&l);
            match classify(l.trim_end()) {
                Line::Result(r) => result = Some(r.to_string()),
                Line::Step(s) => step(s),
                Line::Other(o) if !o.is_empty() => {
                    other.push(o.to_string());
                    if other.len() > 30 {
                        other.remove(0);
                    }
                }
                _ => {}
            }
        }
    }
    let _ = child.wait();
    done.store(true, std::sync::atomic::Ordering::Relaxed);
    let _ = watch.join();
    let err = err.join().unwrap_or_default();
    killer.0.lock().unwrap().0 = None;
    if killer.killed() {
        return Err("Detenido".into());
    }
    if late.load(std::sync::atomic::Ordering::Relaxed) {
        return Err(format!("El modelo tardó más de {} s y se detuvo. Revisa bucles sin fin o sube voxel= (menos detalle).", timeout.as_secs()));
    }
    result.ok_or_else(|| format!("Blender se cerró sin terminar el modelo.\n{}", if err.is_empty() { other.join("\n") } else { err }))
}

fn tail(r: Option<impl std::io::Read>) -> String {
    let mut v: Vec<String> = Vec::new();
    if let Some(r) = r {
        for l in BufReader::new(r).split(b'\n').map_while(Result::ok) {
            v.push(String::from_utf8_lossy(&l).trim_end().to_string());
            if v.len() > 20 {
                v.remove(0);
            }
        }
    }
    v.retain(|l| !l.is_empty() && !l.starts_with("nanobind:") && !l.starts_with(" - "));
    v.join("\n")
}

pub const MODELS_DIR: &str = "assets/models";

#[derive(serde::Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Placed {
    /// Scene ready to drop in the game (relative to the project).
    pub scene: String,
    pub files: Vec<String>,
    /// Files already in the project; nothing was written if there are any.
    pub conflicts: Vec<String>,
}

fn godot_run(godot: &Path, project: &Path, args: &[&str]) -> Result<String, String> {
    use std::io::Read;
    let mut c = crate::process::command(godot);
    c.args(["--headless", "--path"]).arg(project).args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn().map_err(|e| format!("No se pudo iniciar Godot: {e}"))?;
    let (o, e) = (child.stdout.take(), child.stderr.take());
    let read = |r: Option<Box<dyn Read + Send>>| std::thread::spawn(move || { let mut b = Vec::new(); if let Some(mut r) = r { let _ = r.read_to_end(&mut b); } String::from_utf8_lossy(&b).into_owned() });
    let (o, e) = (read(o.map(|x| Box::new(x) as _)), read(e.map(|x| Box::new(x) as _)));
    let end = Instant::now() + Duration::from_secs(300);
    loop {
        match child.try_wait() {
            Ok(None) if Instant::now() > end => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Godot tardó demasiado en importar el modelo".into());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(80)),
            _ => break,
        }
    }
    Ok(format!("{}\n{}", o.join().unwrap_or_default(), e.join().unwrap_or_default()))
}

/// Copies a built model (or its spritesheet) into the game and leaves a scene ready to use.
/// Existing files are only replaced with `overwrite`; an existing scene is never touched.
pub fn place(godot: &Path, lib_base: &Path, project: &Path, slug: &str, sheet: bool, overwrite: bool) -> Result<Placed, String> {
    if !valid_slug(slug) {
        return Err(format!("Nombre de modelo no válido: '{slug}'"));
    }
    let out = out_dir(project, slug);
    let (src, info, name, scene) = if sheet {
        (out.join("sheet.png"), out.join("sheet.json"), format!("{slug}_sheet.png"), format!("{slug}_2d.tscn"))
    } else {
        (out.join("model.glb"), out.join("report.json"), format!("{slug}.glb"), format!("{slug}.tscn"))
    };
    if !src.is_file() || !info.is_file() {
        return Err(if sheet { "Genera antes la spritesheet".into() } else { "Construye antes el modelo".to_string() });
    }
    let rel = format!("{MODELS_DIR}/{slug}");
    let dir = project.join(&rel);
    let mut p = Placed { scene: format!("{rel}/{scene}"), ..Default::default() };
    if dir.join(&name).exists() && !overwrite {
        p.conflicts.push(format!("{rel}/{name}"));
        return Ok(p);
    }
    unpack_library(lib_base)?;
    let script = lib_base.join("lemon3d/place.gd");
    let io = |e: std::io::Error| e.to_string();
    std::fs::create_dir_all(&dir).map_err(io)?;
    std::fs::copy(&src, dir.join(&name)).map_err(io)?;
    if !sheet {
        let shader = project.join(MODELS_DIR).join("lemon_toon.gdshader");
        if !shader.exists() {
            std::fs::copy(lib_base.join("lemon3d/lemon_toon.gdshader"), shader).map_err(io)?;
        }
    }
    let res = format!("res://{rel}");
    let step = |mode: &str| -> Result<(), String> {
        let out = godot_run(godot, project, &["--script", &script.to_string_lossy(), "--", mode, &res, slug, &info.to_string_lossy()])?;
        if out.contains("LEMON_OK") {
            return Ok(());
        }
        let why: Vec<&str> = out.lines().filter(|l| l.contains("LEMON_ERROR") || l.contains("ERROR")).take(6).collect();
        Err(format!("Godot no pudo preparar el modelo: {}", why.join("\n").replace("LEMON_ERROR ", "")))
    };
    godot_run(godot, project, &["--import"])?;
    if sheet {
        step("sheet")?;
    } else {
        step("prepare")?;
        godot_run(godot, project, &["--import"])?;
        step("scene")?;
    }
    let mut files: Vec<String> = std::fs::read_dir(&dir).map_err(io)?.flatten().filter(|e| e.path().is_file()).map(|e| format!("{rel}/{}", e.file_name().to_string_lossy())).filter(|f| !f.ends_with(".import")).collect();
    files.sort();
    p.files = files;
    Ok(p)
}

const HELP: &str = "Uso: lemon-3d <orden> [modelo] [opciones]
  docs                     Guía completa de lemon3d (léela antes de modelar).
  list                     Modelos del proyecto.
  build <modelo>           Construye, valida, exporta .glb y renderiza vistas. --set clave=valor prueba un parámetro.
  check <modelo>           Solo valida.
  look <modelo> [archivo]  Mira un .blend, .glb, .fbx u .obj de refs/ (o del proyecto): vistas, cabeza de cerca, medidas y piezas.
  render <modelo>          Una vista: --angle 30 --tilt 10 --zoom head|torso --clip walk --time 0.25
  sheet <modelo>           Spritesheet: --size 128 --frames 8 --clips idle,walk --dirs side,front --pixel
  place <modelo> [--sheet] [--overwrite]   Lo pone en el juego (assets/models/<modelo>/) con su escena lista. Solo si el usuario lo pide.";

/// `lemon-3d …` run by an agent. Prints a short report and the images to look at.
pub fn agent(argv: &[String]) -> i32 {
    let project = std::env::current_dir().unwrap_or_default();
    let (cmd, rest) = argv.split_first().map(|(c, r)| (c.as_str(), r)).unwrap_or(("help", &[]));
    match cmd {
        "docs" => { println!("{}", guide()); return 0; }
        "list" => {
            for m in models(&project) { println!("{m}"); }
            return 0;
        }
        "build" | "check" | "render" | "sheet" | "place" | "look" => {}
        "help" | "-h" | "--help" => { println!("{HELP}"); return 0; }
        other => { eprintln!("Orden desconocida: {other}\n{HELP}"); return 2; }
    }
    let Some((slug, extra)) = rest.split_first() else { eprintln!("Falta el nombre del modelo\n{HELP}"); return 2 };
    let lib = std::env::temp_dir().join("lemon-studio-3d");
    if cmd == "place" {
        let Some(godot) = std::env::var_os(crate::godot_proxy::REAL).map(PathBuf::from) else { eprintln!("No hay Godot configurado"); return 1 };
        let has = |f: &str| extra.iter().any(|a| a == f);
        return match place(&godot, &lib, &project, slug, has("--sheet"), has("--overwrite")) {
            Ok(p) if !p.conflicts.is_empty() => { eprintln!("Ya existe {}. Pregunta al usuario antes de repetir con --overwrite.", p.conflicts.join(", ")); 1 }
            Ok(p) => { println!("Escena lista: {}\n{}", p.scene, p.files.join("\n")); 0 }
            Err(e) => { eprintln!("{e}"); 1 }
        };
    }
    let Some(bin) = std::env::var_os(ENV).map(PathBuf::from).filter(|p| p.is_file()).or_else(|| system_candidates().into_iter().next()) else {
        eprintln!("Blender aún no está listo. Lemon Studio lo instala solo al abrirse: espera a que termine la descarga y repite la orden.");
        return 1;
    };
    let mut extra = extra.to_vec();
    if cmd == "look" && extra.first().is_some_and(|a| !a.starts_with("--")) {
        extra.insert(0, "--file".into());
    }
    match run(&bin, &lib, &project, cmd, slug, &extra, Duration::from_secs(300), &Killer::default(), &|_| {}) {
        Ok(json) => {
            let (text, ok) = summary(&json, &out_dir(Path::new(""), slug));
            println!("{text}");
            i32::from(!ok)
        }
        Err(e) => { eprintln!("{e}"); 1 }
    }
}

/// Folders of models3d/ that have a model.py.
pub fn models(project: &Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(project.join("models3d")).into_iter().flatten().flatten()
        .filter(|e| e.path().join("model.py").is_file())
        .map(|e| e.file_name().to_string_lossy().into_owned()).filter(|s| valid_slug(s)).collect();
    v.sort();
    v
}

/// What the AI needs from the JSON result, in few tokens. Second value: success.
pub fn summary(json: &str, out: &Path) -> (String, bool) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else { return (json.to_string(), false) };
    let mut t = Vec::new();
    if let Some(e) = v["error"].as_str() {
        t.push(match v["line"].as_u64() {
            Some(l) => format!("ERROR en model.py línea {l}: {e}\n  {}", v["code"].as_str().unwrap_or("")),
            None => format!("ERROR: {e}\n{}", v["trace"].as_str().unwrap_or("")),
        });
        return (t.join("\n"), false);
    }
    let ok = v["ok"].as_bool().unwrap_or(false);
    let s = &v["stats"];
    if s.is_object() {
        let size: Vec<String> = s["size"].as_array().into_iter().flatten().filter_map(|n| n.as_f64()).map(|n| format!("{n:.2}")).collect();
        let heavy: Vec<String> = s["heaviest"].as_array().into_iter().flatten().take(3).map(|h| format!("{} {}", h[0].as_str().unwrap_or(""), h[1])).collect();
        t.push(format!("{} · {} triángulos ({}) · {} m", if v["look"].is_string() { "Referencia 3D" } else if ok { "Construido" } else { "Construido CON ERRORES" }, s["triangles"], heavy.join(", "), size.join(" × ")));
    }
    for i in v["issues"].as_array().into_iter().flatten() {
        let level = match i["level"].as_str() { Some("error") => "ERROR", Some("warning") => "AVISO", _ => "nota" };
        t.push(format!("[{level}] {} → {}", i["message"].as_str().unwrap_or(""), i["fix"].as_str().unwrap_or("")));
    }
    for (key, label) in [("parts", "Piezas del asset"), ("bones", "Huesos"), ("figures", "Dibujos de la lámina (x, y, ancho, alto)")] {
        let n: Vec<&str> = v["base"][key].as_array().into_iter().flatten().filter_map(|x| x.as_str()).take(120).collect();
        if !n.is_empty() {
            t.push(format!("{label}: {}", n.join(", ")));
        }
    }
    let clips: Vec<&str> = v["clips"].as_array().into_iter().flatten().filter_map(|c| c["name"].as_str()).collect();
    if !clips.is_empty() {
        t.push(format!("Animaciones: {}", clips.join(", ")));
    }
    for c in v["compare"].as_array().into_iter().flatten() {
        let zones: Vec<&str> = c["zones"].as_array().into_iter().flatten().filter_map(|z| z.as_str()).collect();
        t.push(match c["error"].as_str() {
            Some(e) => format!("Referencia {}: {e}", c["view"].as_str().unwrap_or("")),
            None => format!("Referencia {}: coincide {:.0} %{}", c["view"].as_str().unwrap_or(""), c["match"].as_f64().unwrap_or(0.0) * 100.0, if zones.is_empty() { String::new() } else { format!(" · {}", zones.join("; ")) }),
        });
    }
    let imgs: Vec<String> = v["files"].as_array().into_iter().flatten().filter_map(|f| f.as_str()).filter(|f| f.ends_with(".png")).map(|f| out.join(f).to_string_lossy().replace('\\', "/")).collect();
    if !imgs.is_empty() {
        t.push(format!("MIRA estas imágenes antes de seguir:\n{}", imgs.join("\n")));
    }
    (t.join("\n"), ok)
}

#[cfg(test)]
mod tests {
    use super::*;

    // lemon-3d-studio-AC-1
    #[test]
    fn versions_are_read_and_old_ones_rejected() {
        assert_eq!(parse_version("Blender 5.2.6 LTS\n\tbuild date: x"), Some((5, 2)));
        assert_eq!(parse_version("Color management: x\nBlender 4.5.9"), Some((4, 5)));
        assert_eq!(parse_version("Godot 4.6"), None);
        assert!(supported((4, 5)) && supported((5, 0)) && !supported((4, 4)) && !supported((3, 6)));
    }

    // lemon-3d-studio-AC-2
    #[test]
    fn args_are_headless_and_cannot_redirect_the_output() {
        let v = args(Path::new("/l/cli.py"), Path::new("/g/juego"), "build", "eva", &["--out".into(), "/etc".into()]);
        assert_eq!(&v[..5], ["--background", "--factory-startup", "--python-exit-code", "3", "--python"]);
        let last = v.iter().rposition(|a| a == "--out").unwrap();
        assert!(Path::new(&v[last + 1]).ends_with(".lemon/3d/eva"));
        assert!(v.iter().position(|a| a == "/etc").unwrap() < last, "the last --out wins in argparse");
    }

    // lemon-3d-studio-AC-2
    #[test]
    fn slugs_cannot_escape_the_project() {
        for ok in ["eva", "espada_larga", "nave-2"] { assert!(valid_slug(ok), "{ok}"); }
        for bad in ["", "../x", "a/b", "Eva", "-x", "a b", "c:"] { assert!(!valid_slug(bad), "{bad}"); }
    }

    // lemon-3d-studio-AC-2
    #[test]
    fn errors_reach_the_agent_with_file_and_line() {
        let (t, ok) = summary(r#"{"ok":false,"error":"Proporción desconocida 'cadera'","line":12,"code":"c = Character(cadera=1)"}"#, Path::new("/o"));
        assert!(!ok && t.contains("línea 12") && t.contains("cadera=1"), "{t}");
    }

    // lemon-3d-studio-AC-4
    #[test]
    fn report_is_short_and_points_to_the_images() {
        let j = r#"{"ok":true,"stats":{"triangles":900,"size":[1,2,3.456],"heaviest":[["Pelo",500]]},"issues":[{"level":"warning","message":"M","fix":"F"}],"clips":[{"name":"idle"}],"compare":[{"view":"front","match":0.91,"zones":["torso: ancha un 14%"]}],"files":["model.glb","views.png"]}"#;
        let (t, ok) = summary(j, Path::new("/o"));
        assert!(ok);
        for s in ["900 triángulos", "[AVISO] M → F", "idle", "coincide 91 %", "torso: ancha", "views.png"] { assert!(t.contains(s), "{s} in {t}"); }
        assert!(!t.contains("model.glb"));
    }

    #[test]
    fn library_unpacks_and_refreshes() {
        let d = tempfile::tempdir().unwrap();
        let cli = unpack_library(d.path()).unwrap();
        assert!(cli.is_file() && d.path().join("lemon3d/character.py").is_file());
        std::fs::write(&cli, "viejo").unwrap();
        unpack_library(d.path()).unwrap();
        assert!(std::fs::read_to_string(&cli).unwrap().contains("L3D "));
    }

    #[test]
    fn output_lines_are_classified() {
        assert_eq!(classify("L3D {}"), Line::Result("{}"));
        assert_eq!(classify("L3P Modelando"), Line::Step("Modelando"));
        assert_eq!(classify("Fra:1"), Line::Other("Fra:1"));
    }

    fn real() -> Option<PathBuf> {
        std::env::var_os("LEMON_TEST_BLENDER").map(PathBuf::from)
    }

    fn project(model: &str) -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("project.godot"), "config_version=5\n").unwrap();
        std::fs::create_dir_all(d.path().join("models3d/m")).unwrap();
        std::fs::write(d.path().join("models3d/m/model.py"), model).unwrap();
        d
    }

    // lemon-3d-studio-AC-2 — LEMON_TEST_BLENDER=<ruta> cargo test blender_real -- --ignored
    #[test]
    #[ignore]
    fn blender_real_builds_explains_errors_and_stops() {
        let bin = real().expect("LEMON_TEST_BLENDER");
        let lib = tempfile::tempdir().unwrap();
        let go = |m: &str, secs: u64, k: &Killer| { let p = project(m); let r = run(&bin, lib.path(), p.path(), "build", "m", &[], Duration::from_secs(secs), k, &|_| {}); (r, p) };
        let (r, p) = go("from lemon3d import *\ndef build(p):\n    box((1,1,1),(0,0,.5))\n", 60, &Killer::default());
        assert!(summary(&r.unwrap(), Path::new("/")).1);
        assert!(out_dir(p.path(), "m").join("model.glb").is_file());
        let (r, _p) = go("from lemon3d import *\ndef build(p):\n    x = 1\n    boxx(1)\n", 60, &Killer::default());
        assert!(summary(&r.unwrap(), Path::new("/")).0.contains("línea 4"));
        let (r, _p) = go("def build(p):\n    while True: pass\n", 6, &Killer::default());
        assert!(r.unwrap_err().contains("tardó más de 6 s"));
        let k = Killer::default();
        let k2 = k.clone();
        std::thread::spawn(move || { std::thread::sleep(Duration::from_secs(3)); k2.kill(); });
        let t = Instant::now();
        assert_eq!(go("def build(p):\n    while True: pass\n", 60, &k).0.unwrap_err(), "Detenido");
        assert!(t.elapsed() < Duration::from_secs(15));
    }

    // lemon-3d-studio-AC-7 — also needs LEMON_TEST_GODOT
    #[test]
    #[ignore]
    fn blender_real_place_in_godot() {
        let bin = real().expect("LEMON_TEST_BLENDER");
        let godot = PathBuf::from(std::env::var_os("LEMON_TEST_GODOT").expect("LEMON_TEST_GODOT"));
        let lib = tempfile::tempdir().unwrap();
        let p = project("from lemon3d import *\ndef build(p):\n    c = Character('M')\n    c.body().face().hair().top().pants().boots()\n    return c.animate('idle', 'attack')\n");
        for (cmd, extra) in [("build", vec![]), ("sheet", vec!["--size".to_string(), "64".into(), "--frames".into(), "4".into()])] {
            let r = run(&bin, lib.path(), p.path(), cmd, "m", &extra, Duration::from_secs(120), &Killer::default(), &|_| {}).unwrap();
            assert!(summary(&r, Path::new("/")).1, "{r}");
        }
        for sheet in [false, true] {
            let r = place(&godot, lib.path(), p.path(), "m", sheet, false).unwrap();
            assert!(r.conflicts.is_empty() && p.path().join(&r.scene).is_file(), "{r:?}");
            assert_eq!(place(&godot, lib.path(), p.path(), "m", sheet, false).unwrap().conflicts.len(), 1, "never overwrites by itself");
        }
        // The user's changes to the scene survive an update of the model.
        let scene = p.path().join("assets/models/m/m.tscn");
        let mine = std::fs::read_to_string(&scene).unwrap().replace("\"M\"", "\"Mio\"");
        std::fs::write(&scene, &mine).unwrap();
        place(&godot, lib.path(), p.path(), "m", false, true).unwrap();
        assert_eq!(std::fs::read_to_string(&scene).unwrap(), mine);
        std::fs::write(p.path().join("t.gd"), r#"extends SceneTree
func _initialize() -> void:
	var a: Node = load("res://assets/models/m/m.tscn").instantiate()
	root.add_child(a)
	var ap: AnimationPlayer = a.find_child("AnimationPlayer", true, false)
	var mesh: MeshInstance3D = a.find_children("*", "MeshInstance3D", true, false)[0]
	var b: Node = load("res://assets/models/m/m_2d.tscn").instantiate()
	root.add_child(b)
	var toon := false
	for m: MeshInstance3D in a.find_children("*", "MeshInstance3D", true, false):
		for i in m.mesh.get_surface_count():
			toon = toon or m.mesh.surface_get_material(i) is ShaderMaterial
	print("R ", a.get_class(), " ", ap.autoplay, " ", ap.get_animation("idle").loop_mode, ap.get_animation("attack").loop_mode, " ", mesh.skin != null, " ", toon, " ", b.get_node("Sprite").sprite_frames.get_frame_count("idle"))
	quit()
"#).unwrap();
        let out = godot_run(&godot, p.path(), &["--script", "res://t.gd"]).unwrap();
        assert!(out.contains("R CharacterBody3D idle 10 true true 4"), "{out}");
        assert!(!out.contains("ERROR"), "{out}");
    }
}
