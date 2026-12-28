//! Intelligent Plus ingestion.
//! - Videos from links (YouTube, Vimeo, X, Bilibili, direct .mp4…) are downloaded with yt-dlp,
//!   fetched on demand (checksum-verified) into the app's data folder. Only the H.264 video track
//!   is taken (no audio, no ffmpeg needed) so the webview can decode it and pull frames from it.
//!   The video stays in the app cache, never in the game project.
//! - Web pages: text (to page.md) and their images (artbooks, ArtStation, wikis…) downloaded into
//!   the reference's folder, so the agent studies the real material and not a description of it.
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Manager};

const YTDLP_BASE: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";
const MAX_VIDEO: u64 = 1536 * 1024 * 1024;
const MAX_PAGE_IMAGES: usize = 40;

#[cfg(windows)]
const YTDLP_ASSET: &str = "yt-dlp.exe";
#[cfg(target_os = "macos")]
const YTDLP_ASSET: &str = "yt-dlp_macos";
#[cfg(all(unix, not(target_os = "macos")))]
const YTDLP_ASSET: &str = "yt-dlp_linux";

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36")
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .expect("http client")
}

fn cache_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_cache_dir().map_err(|e| e.to_string())?.join("knowledge"))
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// yt-dlp from the app data folder; downloaded (and verified against the release's SHA2-256SUMS) once.
async fn ensure_ytdlp(app: &AppHandle, ch: &Channel<String>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("tools");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let bin = dir.join(YTDLP_ASSET);
    if bin.is_file() {
        return Ok(bin);
    }
    let _ = ch.send("Descargando el lector de vídeos (yt-dlp, solo la primera vez)…".into());
    let c = http();
    let sums = c.get(format!("{YTDLP_BASE}SHA2-256SUMS")).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("No se pudo descargar yt-dlp: {e}"))?.text().await.map_err(|e| e.to_string())?;
    let want = sums
        .lines()
        .find_map(|l| {
            let mut it = l.split_whitespace();
            let (h, n) = (it.next()?, it.next()?);
            (n.trim_start_matches('*') == YTDLP_ASSET).then(|| h.to_lowercase())
        })
        .ok_or("yt-dlp: no se encontró la suma de verificación")?;
    let bytes = c.get(format!("{YTDLP_BASE}{YTDLP_ASSET}")).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("No se pudo descargar yt-dlp: {e}"))?.bytes().await.map_err(|e| e.to_string())?;
    if sha256_hex(&bytes) != want {
        return Err("yt-dlp: la suma de verificación no coincide; descarga descartada".into());
    }
    let tmp = dir.join(format!("{YTDLP_ASSET}.part"));
    std::fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755));
    }
    std::fs::rename(&tmp, &bin).map_err(|e| e.to_string())?;
    Ok(bin)
}

#[derive(serde::Serialize)]
pub struct MediaFile {
    pub path: String,
    pub title: String,
    pub duration: f64,
    pub bytes: u64,
}

/// Downloads the video at `url` (cached per URL). Progress lines go to `on_progress`.
#[tauri::command]
pub async fn media_download(app: AppHandle, url: String, on_progress: Channel<String>) -> Result<MediaFile, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("El enlace debe empezar por https://".into());
    }
    let say = |s: &str| { let _ = on_progress.send(s.to_string()); };
    let bin = ensure_ytdlp(&app, &on_progress).await?;
    let dir = cache_root(&app)?.join(&sha256_hex(url.as_bytes())[..16]);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if let Some(done) = find_source(&dir) {
        let meta = std::fs::read_to_string(dir.join("meta.txt")).unwrap_or_default();
        let (title, duration) = parse_meta(&meta);
        say("Vídeo ya descargado antes: reutilizándolo.");
        let bytes = std::fs::metadata(&done).map(|m| m.len()).unwrap_or(0);
        return Ok(MediaFile { path: done.to_string_lossy().into(), title, duration, bytes });
    }
    say("Descargando el vídeo (solo imagen, hasta 1080p)…");
    let out_tpl = dir.join("source.%(ext)s");
    let mut cmd = crate::process::command(&bin);
    cmd.args([
        "--no-playlist", "--no-part", "--newline", "--no-mtime", "--no-simulate",
        "-f", "bv*[ext=mp4][vcodec^=avc1][height<=1080]/b[ext=mp4][height<=1080]/bv*[ext=mp4][height<=1080]/b[ext=mp4]/bv*[height<=1080]/b",
        "--max-filesize", "1500M",
        "--print", "before_dl:META %(title)s|%(duration)s",
        "-o",
    ])
    .arg(&out_tpl);
    // YouTube needs a JavaScript runtime for some formats; Node is used when installed.
    if let Some(node) = on_path(if cfg!(windows) { "node.exe" } else { "node" }) {
        cmd.arg("--js-runtimes").arg(format!("node:{}", node.display()));
    }
    cmd.arg(&url)
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    let (title, duration, status, tail) = tauri::async_runtime::spawn_blocking({
        let tx = on_progress.clone();
        move || -> Result<(String, f64, bool, String), String> {
            let mut child = cmd.spawn().map_err(|e| format!("No se pudo ejecutar yt-dlp: {e}"))?;
            let err = child.stderr.take();
            let err_thread = std::thread::spawn(move || {
                let mut last = String::new();
                if let Some(e) = err { for l in BufReader::new(e).lines().map_while(Result::ok) { last = l; } }
                last
            });
            let (mut title, mut duration, mut shown) = (String::new(), 0.0, 0u8);
            if let Some(o) = child.stdout.take() {
                for line in BufReader::new(o).lines().map_while(Result::ok) {
                    if let Some(m) = line.strip_prefix("META ") {
                        let (t, d) = parse_meta(m);
                        title = t;
                        duration = d;
                        let _ = std::fs::write(dir_meta(&out_tpl), m);
                    } else if line.contains("[download]") && line.contains('%') {
                        // ~every 10 %
                        let pct = line.split_whitespace().find(|w| w.ends_with('%')).and_then(|w| w.trim_end_matches('%').parse::<f64>().ok()).unwrap_or(0.0);
                        if pct as u8 / 10 > shown { shown = pct as u8 / 10; let _ = tx.send(format!("Descargando… {pct:.0} %")); }
                    }
                }
            }
            let ok = child.wait().map(|s| s.success()).unwrap_or(false);
            Ok((title, duration, ok, err_thread.join().unwrap_or_default()))
        }
    })
    .await
    .map_err(|e| e.to_string())??;
    let Some(path) = find_source(&dir) else {
        return Err(if status { "yt-dlp no produjo ningún vídeo".into() } else { format!("No se pudo descargar el vídeo: {}", tail.trim()) });
    };
    let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    Ok(MediaFile { path: path.to_string_lossy().into(), title, duration, bytes })
}

fn on_path(exe: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join(exe)).find(|p| p.is_file())
}

fn dir_meta(tpl: &Path) -> PathBuf {
    tpl.with_file_name("meta.txt")
}

fn parse_meta(m: &str) -> (String, f64) {
    let (t, d) = m.rsplit_once('|').unwrap_or((m, ""));
    (t.trim().to_string(), d.trim().parse().unwrap_or(0.0))
}

fn find_source(dir: &Path) -> Option<PathBuf> {
    std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).find(|p| {
        let n = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
        n.starts_with("source.") && !n.ends_with(".part") && !n.ends_with(".ytdl") && p.metadata().map(|m| m.len() > 1024).unwrap_or(false)
    })
}

/// Bytes of a downloaded video, for the webview to decode frames. Only files under the app's knowledge cache.
#[tauri::command]
pub fn media_read(app: AppHandle, path: String) -> Result<Response, String> {
    let root = cache_root(&app)?.canonicalize().map_err(|e| e.to_string())?;
    let p = PathBuf::from(&path).canonicalize().map_err(|e| e.to_string())?;
    if !p.starts_with(&root) {
        return Err("Ruta fuera de la caché de vídeos".into());
    }
    let len = std::fs::metadata(&p).map_err(|e| e.to_string())?.len();
    if len > MAX_VIDEO {
        return Err("Vídeo demasiado grande".into());
    }
    Ok(Response::new(std::fs::read(&p).map_err(|e| e.to_string())?))
}

#[derive(serde::Serialize)]
pub struct PageResult {
    pub title: String,
    pub text_chars: usize,
    pub images: Vec<String>,
    pub video: bool,
}

/// `<root>/<dir>` must be inside `.lemon/knowledge/`.
fn knowledge_dir(root: &str, dir: &str) -> Result<PathBuf, String> {
    if dir.contains("..") || !dir.replace('\\', "/").starts_with(".lemon/knowledge/") {
        return Err("Carpeta no válida".into());
    }
    let p = Path::new(root).join(dir);
    std::fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    Ok(p)
}

/// Value of attribute `name` inside one tag's text (`<img src="…" …>`).
fn attr(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = lower[from..].find(name) {
        let at = from + i;
        from = at + name.len();
        let before = lower[..at].chars().last().unwrap_or(' ');
        if !(before.is_whitespace() || before == '<') {
            continue;
        }
        let rest = tag[from..].trim_start();
        let Some(rest) = rest.strip_prefix('=') else { continue };
        let rest = rest.trim_start();
        let (q, body) = match rest.chars().next()? {
            '"' => ('"', &rest[1..]),
            '\'' => ('\'', &rest[1..]),
            _ => (' ', rest),
        };
        let end = body.find(|c: char| c == q || (q == ' ' && (c == '>' || c.is_whitespace()))).unwrap_or(body.len());
        return Some(html_unescape(&body[..end]));
    }
    None
}

fn html_unescape(s: &str) -> String {
    s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ")
}

/// Each `<name …>` opening tag's text.
fn tags<'a>(html: &'a str, name: &str) -> Vec<&'a str> {
    let lower = html.to_ascii_lowercase();
    let open = format!("<{name}");
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(i) = lower[from..].find(&open) {
        let start = from + i;
        let after = lower[start + open.len()..].chars().next().unwrap_or('>');
        let end = lower[start..].find('>').map(|e| start + e + 1).unwrap_or(lower.len());
        if after.is_whitespace() || after == '>' || after == '/' {
            out.push(&html[start..end]);
        }
        from = end.max(start + 1);
    }
    out
}

/// Visible text: drops script/style/noscript/svg, strips tags, collapses whitespace.
fn visible_text(html: &str) -> String {
    let mut s = html.to_string();
    for t in ["script", "style", "noscript", "svg", "head"] {
        loop {
            let lower = s.to_ascii_lowercase();
            let Some(a) = lower.find(&format!("<{t}")) else { break };
            let close = format!("</{t}>");
            let b = lower[a..].find(&close).map(|b| a + b + close.len()).unwrap_or(s.len());
            s.replace_range(a..b, " ");
        }
    }
    let mut out = String::with_capacity(s.len() / 3);
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => { in_tag = true; out.push(' '); }
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    let text = html_unescape(&out);
    let mut lines: Vec<String> = Vec::new();
    for l in text.split('\n') {
        let l = l.split_whitespace().collect::<Vec<_>>().join(" ");
        if l.len() > 1 { lines.push(l); }
    }
    lines.join("\n")
}

fn meta_content(html: &str, key: &str) -> Option<String> {
    tags(html, "meta").into_iter().find(|t| attr(t, "property").or_else(|| attr(t, "name")).is_some_and(|v| v.eq_ignore_ascii_case(key))).and_then(|t| attr(t, "content"))
}

/// Largest candidate of a srcset (`a.jpg 320w, b.jpg 1280w`).
fn best_srcset(s: &str) -> Option<String> {
    s.split(',')
        .filter_map(|part| {
            let mut it = part.split_whitespace();
            let url = it.next()?;
            let w = it.next().and_then(|d| d.trim_end_matches(['w', 'x']).parse::<f64>().ok()).unwrap_or(1.0);
            Some((w, url.to_string()))
        })
        .max_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal))
        .map(|(_, u)| u)
}

fn image_candidates(html: &str, base: &reqwest::Url) -> Vec<reqwest::Url> {
    let mut raw: Vec<String> = Vec::new();
    for k in ["og:image", "twitter:image", "og:image:url"] {
        if let Some(v) = meta_content(html, k) { raw.push(v); }
    }
    for t in tags(html, "img").into_iter().chain(tags(html, "source")) {
        if let Some(s) = attr(t, "srcset").or_else(|| attr(t, "data-srcset")).and_then(|s| best_srcset(&s)) { raw.push(s); }
        for a in ["data-original", "data-full", "data-src", "data-lazy-src", "src"] {
            if let Some(v) = attr(t, a) { raw.push(v); break; }
        }
    }
    for t in tags(html, "a") {
        if let Some(h) = attr(t, "href") {
            let l = h.to_ascii_lowercase();
            if [".jpg", ".jpeg", ".png", ".webp"].iter().any(|e| l.split('?').next().unwrap_or("").ends_with(e)) { raw.push(h); }
        }
    }
    let mut seen = std::collections::HashSet::new();
    raw.into_iter()
        .filter(|u| !u.starts_with("data:"))
        .filter_map(|u| base.join(u.trim()).ok())
        .filter(|u| u.scheme() == "https" || u.scheme() == "http")
        .filter(|u| {
            let p = u.path().to_ascii_lowercase();
            !(p.ends_with(".svg") || p.ends_with(".ico") || p.contains("logo") || p.contains("avatar") || p.contains("icon") || p.contains("sprite") || p.contains("pixel"))
        })
        .filter(|u| seen.insert(u.as_str().to_string()))
        .collect()
}

/// Downloads a page's text and images into the reference folder.
#[tauri::command]
pub async fn web_page_fetch(root: String, dir: String, url: String, on_progress: Channel<String>) -> Result<PageResult, String> {
    let folder = knowledge_dir(&root, &dir)?;
    let base = reqwest::Url::parse(&url).map_err(|_| "Enlace no válido".to_string())?;
    let c = http();
    let _ = on_progress.send("Leyendo la página…".into());
    let resp = c.get(base.clone()).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("No se pudo abrir la página: {e}"))?;
    let ctype = resp.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    if ctype.starts_with("image/") {
        let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
        let ext = ext_for(&ctype);
        std::fs::write(folder.join(format!("web_01.{ext}")), &bytes).map_err(|e| e.to_string())?;
        return Ok(PageResult { title: base.path().rsplit('/').next().unwrap_or("imagen").into(), text_chars: 0, images: vec![format!("web_01.{ext}")], video: false });
    }
    let html = resp.text().await.map_err(|e| e.to_string())?;
    let title = meta_content(&html, "og:title")
        .or_else(|| tags(&html, "title").first().and_then(|t| {
            let lower = html.to_ascii_lowercase();
            let a = lower.find(&t.to_ascii_lowercase())? + t.len();
            let b = lower[a..].find("</title>")? + a;
            Some(html_unescape(html[a..b].trim()))
        }))
        .unwrap_or_else(|| base.host_str().unwrap_or("página").to_string());
    let video = meta_content(&html, "og:video").is_some() || meta_content(&html, "og:video:url").is_some();
    let desc = meta_content(&html, "og:description").or_else(|| meta_content(&html, "description")).unwrap_or_default();
    let mut text = visible_text(&html);
    if text.chars().count() > 40_000 { text = text.chars().take(40_000).collect(); }
    let md = format!("# {title}\nFuente: {url}\n\n{desc}\n\n{text}\n");
    std::fs::write(folder.join("page.md"), md).map_err(|e| e.to_string())?;
    let candidates = image_candidates(&html, &base);
    let _ = on_progress.send(format!("Descargando imágenes de la página ({} candidatas)…", candidates.len()));
    let mut images = Vec::new();
    for u in candidates.into_iter().take(120) {
        if images.len() >= MAX_PAGE_IMAGES { break; }
        let Ok(r) = c.get(u.clone()).header(reqwest::header::REFERER, url.as_str()).send().await else { continue };
        if !r.status().is_success() { continue; }
        let ct = r.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
        if !ct.starts_with("image/") || ct.contains("svg") || ct.contains("icon") { continue; }
        let Ok(bytes) = r.bytes().await else { continue };
        // Thumbnails and UI bits are not reference material.
        if bytes.len() < 25_000 || bytes.len() > 15 * 1024 * 1024 { continue; }
        let name = format!("web_{:02}.{}", images.len() + 1, ext_for(&ct));
        if let Ok(mut f) = std::fs::File::create(folder.join(&name)) {
            if f.write_all(&bytes).is_ok() { images.push(name); }
        }
    }
    Ok(PageResult { title, text_chars: text.len(), images, video })
}

fn ext_for(ct: &str) -> &'static str {
    if ct.contains("png") { "png" } else if ct.contains("webp") { "webp" } else if ct.contains("gif") { "gif" } else { "jpg" }
}

/// Keeps the computer awake (not the screen) while long agent work runs, e.g. overnight waves.
#[tauri::command]
pub fn keep_awake(on: bool) {
    power::set(on);
}

mod power {
    use std::sync::atomic::{AtomicBool, Ordering};
    static ON: AtomicBool = AtomicBool::new(false);
    static STARTED: AtomicBool = AtomicBool::new(false);

    pub fn set(on: bool) {
        ON.store(on, Ordering::SeqCst);
        if on && !STARTED.swap(true, Ordering::SeqCst) {
            std::thread::spawn(|| {
                #[cfg(target_os = "macos")]
                let mut caff: Option<std::process::Child> = None;
                loop {
                    let want = ON.load(Ordering::SeqCst);
                    #[cfg(windows)]
                    if want {
                        use windows::Win32::System::Power::{SetThreadExecutionState, ES_SYSTEM_REQUIRED};
                        // Resets the idle timer; without ES_CONTINUOUS nothing stays set if this stops.
                        unsafe { SetThreadExecutionState(ES_SYSTEM_REQUIRED); }
                    }
                    #[cfg(target_os = "macos")]
                    {
                        if want && caff.as_mut().map(|c| c.try_wait().ok().flatten().is_some()).unwrap_or(true) {
                            caff = std::process::Command::new("/usr/bin/caffeinate").args(["-i", "-w", &std::process::id().to_string()]).spawn().ok();
                        } else if !want {
                            if let Some(mut c) = caff.take() { let _ = c.kill(); let _ = c.wait(); }
                        }
                    }
                    let _ = want;
                    std::thread::sleep(std::time::Duration::from_secs(30));
                }
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_parsing_finds_title_text_and_images() {
        let html = r#"<html><head><title>Arte &amp; Co</title><meta property="og:image" content="/big/hero.jpg"><script>var x=1</script></head>
        <body><h1>Diseño</h1><p>Line art limpio</p><img src="a.png" srcset="s.jpg 320w, l.jpg 1600w"><img data-src="lazy.webp"><img src="/logo.png">
        <a href="https://cdn.x.com/full.PNG?x=1">full</a></body></html>"#;
        let base = reqwest::Url::parse("https://site.com/art/page").unwrap();
        let imgs: Vec<String> = image_candidates(html, &base).into_iter().map(|u| u.to_string()).collect();
        assert!(imgs.contains(&"https://site.com/big/hero.jpg".to_string()));
        assert!(imgs.contains(&"https://site.com/art/l.jpg".to_string()));
        assert!(imgs.contains(&"https://site.com/art/lazy.webp".to_string()));
        assert!(imgs.contains(&"https://cdn.x.com/full.PNG?x=1".to_string()));
        assert!(!imgs.iter().any(|u| u.contains("logo")));
        let text = visible_text(html);
        assert!(text.contains("Line art limpio"));
        assert!(!text.contains("var x"));
    }

    #[test]
    fn knowledge_dir_is_confined() {
        let t = std::env::temp_dir();
        assert!(knowledge_dir(t.to_str().unwrap(), "../x").is_err());
        assert!(knowledge_dir(t.to_str().unwrap(), "src/x").is_err());
    }
}
