//! `lemon://` custom protocol: serves the web export cache and registered project dirs
//! with cross-origin isolation headers (threaded Godot web exports need them).
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::http::{Request, Response};
use tauri::{Manager, UriSchemeContext, UriSchemeResponder};

#[derive(Default)]
pub struct WebRoots(pub Mutex<Vec<PathBuf>>);

#[derive(Debug, PartialEq)]
pub enum Root {
    Web(String),
    Project(usize),
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(h, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Maps a URL path to a root and a safe relative path. Any traversal yields None.
pub fn route(path: &str) -> Option<(Root, String)> {
    let mut parts = path.trim_start_matches('/').splitn(3, '/');
    let kind = parts.next()?;
    let id = parts.next()?;
    let rel = percent_decode(parts.next().unwrap_or(""))?;
    if rel.contains('\\') || rel.contains('\0') || rel.starts_with('/') {
        return None;
    }
    let body = rel.strip_suffix('/').unwrap_or(&rel);
    if !body.is_empty() && body.split('/').any(|c| c.is_empty() || c == ".." || c.contains(':')) {
        return None;
    }
    let rel = if rel.is_empty() || rel.ends_with('/') { format!("{rel}index.html") } else { rel };
    let root = match kind {
        "web" if !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric()) => Root::Web(id.to_string()),
        "p" => Root::Project(id.parse().ok()?),
        _ => return None,
    };
    Some((root, rel))
}

/// Joins and canonicalizes; the result must live under the canonical root (blocks symlink escapes).
fn safe_join(base: &std::path::Path, rel: &str) -> Option<PathBuf> {
    let root = base.canonicalize().ok()?;
    let f = base.join(rel).canonicalize().ok()?;
    f.starts_with(&root).then_some(f)
}

pub fn mime(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "wasm" => "application/wasm",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "ogv" => "video/ogg",
        "m4a" => "audio/mp4",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "pdf" => "application/pdf",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn reply(status: u16, body: Vec<u8>, ctype: &str, origin: Option<&str>) -> Response<Vec<u8>> {
    let mut response = Response::builder()
        .status(status)
        .header("Content-Type", ctype)
        .header("Cross-Origin-Opener-Policy", "same-origin")
        .header("Cross-Origin-Embedder-Policy", "require-corp")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .header("Cache-Control", "no-store");
    if let Some(origin) = origin.filter(|o| matches!(*o, "http://tauri.localhost" | "tauri://localhost" | "http://localhost:1420")) {
        response = response.header("Access-Control-Allow-Origin", origin).header("Vary", "Origin");
    }
    response.body(body).unwrap()
}

pub fn handle<R: tauri::Runtime>(ctx: UriSchemeContext<'_, R>, req: Request<Vec<u8>>, responder: UriSchemeResponder) {
    let app = ctx.app_handle().clone();
    let path = req.uri().path().to_string();
    let origin = req.headers().get("Origin").and_then(|v| v.to_str().ok()).map(str::to_string);
    std::thread::spawn(move || {
        let file = route(&path).and_then(|(root, rel)| {
            let base = match root {
                Root::Web(h) => app.path().app_cache_dir().ok()?.join("web").join(h),
                Root::Project(i) => app.state::<WebRoots>().0.lock().ok()?.get(i)?.clone(),
            };
            safe_join(&base, &rel)
        });
        let res = match file.and_then(|f| std::fs::read(&f).ok().map(|b| (f, b))) {
            Some((f, body)) => {
                let ext = f.extension().and_then(|e| e.to_str()).unwrap_or("");
                reply(200, body, mime(ext), origin.as_deref())
            }
            None => reply(404, b"404".to_vec(), "text/plain", origin.as_deref()),
        };
        responder.respond(res);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    // lemon-motor-app-AC-7 lemon-motor-app-AC-8
    #[test]
    fn routes() {
        assert_eq!(route("/web/abc123/index.html"), Some((Root::Web("abc123".into()), "index.html".into())));
        assert_eq!(route("/web/abc123/"), Some((Root::Web("abc123".into()), "index.html".into())));
        assert_eq!(route("/p/2/ui/menu%20a.html"), Some((Root::Project(2), "ui/menu a.html".into())));
        assert_eq!(route("/other/x"), None);
    }

    #[test]
    fn traversal_rejected() {
        assert_eq!(route("/web/abc/../../etc/passwd"), None);
        assert_eq!(route("/p/0/%2e%2e/secret"), None);
        assert_eq!(route("/p/0/a%2F..%2Fb"), None);
        assert_eq!(route("/p/0/a\\b"), None);
        assert_eq!(route("/web/a.b/x"), None);
    }

    // lemon-motor-app-AC-8
    #[test]
    fn absolute_and_drive_rejected() {
        assert_eq!(route("/p/0//etc/passwd"), None);
        assert_eq!(route("/p/0/%2Fetc%2Fpasswd"), None);
        assert_eq!(route("/p/0/%2FUsers/x"), None);
        assert_eq!(route("/p/0/C:/Windows/x"), None);
        assert_eq!(route("/p/0/C%3A/Windows/x"), None);
        assert_eq!(route("/p/0/a/../../x"), None);
        assert_eq!(route("/p/0/a//b"), None);
        assert_eq!(route("/p/0/%00x"), None);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_escape_blocked() {
        let d = std::env::temp_dir().canonicalize().unwrap().join(format!("lemon-proto-{}", std::process::id()));
        let root = d.join("root");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(d.join("secret"), "s").unwrap();
        std::os::unix::fs::symlink(d.join("secret"), root.join("link")).unwrap();
        std::fs::write(root.join("ok"), "o").unwrap();
        let check = |rel: &str| safe_join(&root, rel);
        assert!(check("ok").is_some());
        assert!(check("link").is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn mimes() {
        assert_eq!(mime("wasm"), "application/wasm");
        assert_eq!(mime("pck"), "application/octet-stream");
        assert_eq!(mime("html"), "text/html; charset=utf-8");
        assert_eq!(mime("js"), "text/javascript; charset=utf-8");
        assert_eq!(mime("css"), "text/css; charset=utf-8");
        assert_eq!(mime("png"), "image/png");
        assert_eq!(mime("mp4"), "video/mp4");
        assert_eq!(mime("webm"), "video/webm");
        assert_eq!(mime("zzz"), "application/octet-stream");
    }
}
