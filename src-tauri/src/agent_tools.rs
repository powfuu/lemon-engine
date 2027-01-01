//! Tools agents run as commands through the studio executable (`"$LEMON_TOOLS" lemon-image …`).
//! The CLI agents (Codex, Claude Code) have no image generator of the studio's own; this gives
//! them one that uses the OpenAI key saved in Lemon Studio and ALWAYS sends the project's visual
//! references (global art style + what Intelligent Plus curated) as reference images, so art it
//! makes follows the references and not a generic idea of "anime".
use base64::Engine;
use std::path::{Path, PathBuf};

pub const IMAGE_CMD: &str = "lemon-image";
const MAX_REFS: usize = 10;

/// Some(exit code) when the executable was started as an agent tool.
pub fn dispatch() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some(IMAGE_CMD) => Some(image(&args[1..])),
        Some(crate::blender::CMD) => Some(crate::blender::agent(&args[1..])),
        Some(crate::sprites2d::CMD) => Some(crate::sprites2d::agent(&args[1..])),
        _ => None,
    }
}

const HELP: &str = "Uso: lemon-image --prompt \"…\" --out ruta.png [--size 1024x1024|1536x1024|1024x1536] [--ref imagen]… [--edit imagen] [--no-style] [--project carpeta]
  --prompt / --prompt-file   Qué dibujar (sujeto, composición, encuadre). El estilo sale de las referencias.
  --out                      PNG de salida (se crean las carpetas).
  --ref                      Referencia extra (repetible). Van primero.
  --edit                     Imagen a redibujar (p. ej. un fondo actual): se envía la primera, para conservar composición.
  --no-style                 No añadir las referencias del proyecto.
  --list-refs                Solo muestra las referencias que se enviarían.";

fn image(args: &[String]) -> i32 {
    let mut prompt = String::new();
    let (mut out, mut size, mut project) = (None::<PathBuf>, "1024x1024".to_string(), std::env::current_dir().unwrap_or_default());
    let (mut refs, mut edit, mut style, mut list) = (Vec::<PathBuf>::new(), None::<PathBuf>, true, false);
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let mut val = || it.next().cloned().unwrap_or_default();
        match a.as_str() {
            "--prompt" | "-p" => prompt = val(),
            "--prompt-file" => prompt = std::fs::read_to_string(val()).unwrap_or_default(),
            "--out" | "-o" => out = Some(PathBuf::from(val())),
            "--size" => size = val(),
            "--ref" => refs.push(PathBuf::from(val())),
            "--edit" => edit = Some(PathBuf::from(val())),
            "--project" => project = PathBuf::from(val()),
            "--no-style" => style = false,
            "--list-refs" => list = true,
            "-h" | "--help" => { println!("{HELP}"); return 0; }
            other => { eprintln!("Argumento desconocido: {other}\n{HELP}"); return 2; }
        }
    }
    let mut all: Vec<PathBuf> = edit.iter().cloned().chain(refs).collect();
    if style {
        for r in project_refs(&project) {
            if !all.contains(&r) { all.push(r); }
        }
    }
    all.truncate(MAX_REFS);
    if list {
        for r in &all { println!("{}", r.display()); }
        return 0;
    }
    let Some(out) = out else { eprintln!("Falta --out\n{HELP}"); return 2 };
    if prompt.trim().is_empty() { eprintln!("Falta --prompt\n{HELP}"); return 2; }
    let size = match size.as_str() { "1024x1024" | "1536x1024" | "1024x1536" => size, "landscape" | "wide" => "1536x1024".into(), "portrait" | "tall" => "1024x1536".into(), _ => "1024x1024".into() };
    let data: Vec<String> = all.iter().filter_map(|p| data_url(p)).collect();
    let lead = if data.is_empty() {
        String::new()
    } else if edit.is_some() {
        "La PRIMERA imagen es la pieza actual del juego: conserva su composición, perspectiva, encuadre y elementos jugables (suelos, plataformas, huecos), y redibújala por completo en el estilo de las DEMÁS imágenes de referencia. ".into()
    } else {
        "Copia fielmente el estilo de las imágenes de referencia adjuntas (línea, paleta, sombreado, nivel de detalle, proporciones, acabado). ".into()
    };
    // Only image models: the sprites role may point at a chat model.
    let model = std::env::var("LEMON_IMAGE_MODEL").ok().filter(|m| { let m = m.trim().to_ascii_lowercase(); m.starts_with("gpt-image") || m.starts_with("dall-e") }).unwrap_or_else(|| "gpt-image-1".into());
    eprintln!("[Lemon] Generando imagen con {model} y {} referencias…", data.len());
    let full = format!("{lead}{}", prompt.trim());
    let res = tauri::async_runtime::block_on(crate::commands::openai::openai_image(model, full, size, Some(data)));
    match res {
        Ok(b64) => {
            let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64.trim()) else { eprintln!("Respuesta de imagen no válida"); return 1 };
            if let Some(dir) = out.parent() { let _ = std::fs::create_dir_all(dir); }
            if let Err(e) = std::fs::write(&out, bytes) { eprintln!("No se pudo guardar {}: {e}", out.display()); return 1; }
            println!("{}", out.display());
            0
        }
        Err(e) => {
            eprintln!("[Lemon] No se pudo generar la imagen: {e}");
            if e.contains("API key") { eprintln!("Configura la API key de OpenAI en Lemon Studio → Ajustes → Cuentas."); }
            1
        }
    }
}

fn data_url(p: &Path) -> Option<String> {
    let bytes = std::fs::read(p).ok()?;
    if bytes.is_empty() || bytes.len() > 20 * 1024 * 1024 { return None; }
    let ext = p.extension()?.to_str()?.to_ascii_lowercase();
    let mime = match ext.as_str() { "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "webp" => "image/webp", _ => return None };
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// The project's visual references: global style images, then each active Intelligent Plus
/// reference's curated frames (`refs.json`), alternating so every reference is represented.
pub fn project_refs(project: &Path) -> Vec<PathBuf> {
    let lemon = project.join(".lemon");
    let mut out: Vec<PathBuf> = Vec::new();
    if let Ok(cfg) = std::fs::read_to_string(lemon.join("agent.json")) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&cfg) {
            for f in v["style"].as_array().into_iter().flatten().filter_map(|x| x.as_str()) {
                let name = Path::new(f).file_name().map(PathBuf::from).unwrap_or_default();
                let p = lemon.join("style").join(name);
                if p.is_file() { out.push(p); }
            }
        }
    }
    let kdir = lemon.join("knowledge");
    let mut lists: Vec<Vec<PathBuf>> = Vec::new();
    if let Ok(idx) = std::fs::read_to_string(kdir.join("index.json")) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&idx) {
            for item in v["items"].as_array().into_iter().flatten() {
                if item["enabled"].as_bool() == Some(false) { continue; }
                let Some(id) = item["id"].as_str().filter(|s| s.chars().all(|c| c.is_ascii_alphanumeric())) else { continue };
                let d = kdir.join(id);
                let picks: Vec<String> = std::fs::read_to_string(d.join("refs.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
                lists.push(picks.iter().filter_map(|f| Path::new(f).file_name()).map(|n| d.join(n)).filter(|p| p.is_file()).collect());
            }
        }
    }
    let longest = lists.iter().map(Vec::len).max().unwrap_or(0);
    for i in 0..longest {
        for l in &lists {
            if let Some(p) = l.get(i) { out.push(p.clone()); }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_refs_mix_style_and_active_knowledge() {
        let t = tempfile::tempdir().unwrap();
        let l = t.path().join(".lemon");
        std::fs::create_dir_all(l.join("style")).unwrap();
        std::fs::write(l.join("style/a.png"), b"x").unwrap();
        std::fs::write(l.join("agent.json"), r#"{"style":["a.png","missing.png"]}"#).unwrap();
        for id in ["k1", "k2", "k3"] {
            std::fs::create_dir_all(l.join("knowledge").join(id)).unwrap();
            std::fs::write(l.join("knowledge").join(id).join("f1.jpg"), b"x").unwrap();
            std::fs::write(l.join("knowledge").join(id).join("f2.jpg"), b"x").unwrap();
            std::fs::write(l.join("knowledge").join(id).join("refs.json"), r#"["f1.jpg","f2.jpg","../evil.jpg"]"#).unwrap();
        }
        std::fs::write(l.join("knowledge/index.json"), r#"{"items":[{"id":"k1"},{"id":"k2","enabled":false},{"id":"k3","enabled":true}]}"#).unwrap();
        let r: Vec<String> = project_refs(t.path()).iter().map(|p| p.strip_prefix(t.path()).unwrap().to_string_lossy().replace('\\', "/")).collect();
        assert_eq!(r, vec![".lemon/style/a.png", ".lemon/knowledge/k1/f1.jpg", ".lemon/knowledge/k3/f1.jpg", ".lemon/knowledge/k1/f2.jpg", ".lemon/knowledge/k3/f2.jpg"]);
    }
}
