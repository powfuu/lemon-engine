//! Phone remote. The computer serves the page and, when it can, publishes an
//! HTTPS address so the phone keeps the session after leaving the house.
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
use tauri::Emitter;

const PAGE: &str = include_str!("../../resources/remote.html");
const MAX_FILE: u64 = 8 * 1024 * 1024;
const MAX_SERVE: u64 = 20 * 1024 * 1024;

struct Job {
    id: u64,
    kind: String,
    text: String,
    extra: String,
}

struct Inner {
    token: String,
    port: u16,
    alive: AtomicBool,
    root: Mutex<String>,
    snapshot: Mutex<String>,
    queue: Mutex<Vec<Job>>,
    waiters: Mutex<HashMap<u64, Sender<String>>>,
    seq: AtomicU64,
    ips: Mutex<Vec<String>>,
    public_url: Mutex<String>,
    /// "pending" while the public link is opening, then "public" or "lan".
    reach: Mutex<String>,
    /// Bumped whenever what the phone sees changes; live phones (SSE) wait on `changed`.
    version: Mutex<u64>,
    changed: Condvar,
    /// Wakes the desktop as soon as the phone asks for something (no polling delay).
    app: Option<tauri::AppHandle>,
}

impl Inner {
    /// Tell every live phone that the state changed.
    fn bump(&self) {
        *self.version.lock().unwrap() += 1;
        self.changed.notify_all();
    }
}

pub struct Remote {
    inner: Mutex<Option<Arc<Inner>>>,
    tunnel: Arc<Mutex<Option<Child>>>,
}

impl Default for Remote {
    fn default() -> Self {
        Self { inner: Mutex::new(None), tunnel: Arc::new(Mutex::new(None)) }
    }
}

#[derive(Serialize)]
pub struct RemoteInfo {
    token: String,
    port: u16,
    ips: Vec<String>,
    urls: Vec<String>,
    reach: String,
}

fn lan_ips() -> Vec<String> {
    let mut ips = Vec::new();
    if let Some(ip) = preferred_ip() {
        ips.push(ip);
    }
    let output = if cfg!(windows) {
        std::process::Command::new("ipconfig").output()
    } else {
        std::process::Command::new("ifconfig").output()
    };
    if let Ok(out) = output {
        for line in String::from_utf8_lossy(&out.stdout).lines() {
            let line = line.trim();
            let ip = if let Some(rest) = line.strip_prefix("inet ") {
                rest.split_whitespace().next().unwrap_or("")
            } else if let Some(rest) = line.strip_prefix("IPv4") {
                rest.split(':').nth(1).unwrap_or("").trim()
            } else {
                ""
            };
            if ip.is_empty() || ip.starts_with("127.") || ip.starts_with("169.254.") || ip.contains('%') {
                continue;
            }
            if !ips.iter().any(|e| e == ip) {
                ips.push(ip.to_string());
            }
        }
    }
    // A VPN address answers the UDP trick but the phone is on WiFi. Prefer a private LAN address for the QR.
    ips.sort_by_key(|ip| if private_lan(ip) { 0 } else { 1 });
    ips
}

fn private_lan(ip: &str) -> bool {
    if ip.starts_with("10.") || ip.starts_with("192.168.") { return true; }
    let mut parts = ip.split('.');
    let Some(b) = parts.next().and_then(|s| s.parse::<u8>().ok()) else { return false };
    let Some(c) = parts.next().and_then(|s| s.parse::<u8>().ok()) else { return false };
    b == 172 && (16..=31).contains(&c)
}

fn preferred_ip() -> Option<String> {
    let sock = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.connect("8.8.8.8:80").ok()?;
    match sock.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if !ip.is_loopback() => Some(ip.to_string()),
        _ => None,
    }
}

fn token_ok(got: &str, expect: &str) -> bool {
    got.len() == expect.len() && got.bytes().zip(expect.bytes()).fold(0u8, |a, (x, y)| a | (x ^ y)) == 0
}

fn query_token(target: &str) -> String {
    target.split('?').nth(1).unwrap_or("").split('&').find_map(|p| p.strip_prefix("t=")).unwrap_or("").to_string()
}

fn header<'a>(headers: &'a str, name: &str) -> Option<&'a str> {
    headers.lines().find_map(|l| {
        let (k, v) = l.split_once(':')?;
        (k.eq_ignore_ascii_case(name)).then(|| v.trim())
    })
}

#[tauri::command]
pub fn remote_start(app: tauri::AppHandle, state: tauri::State<Remote>) -> Result<RemoteInfo, String> {
    {
        let guard = state.inner.lock().unwrap();
        if let Some(inner) = guard.as_ref() {
            if inner.alive.load(Ordering::SeqCst) {
                return Ok(info(inner));
            }
        }
    }
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)).map_err(|e| format!("No se pudo abrir el puerto: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = {
        let mut bytes = [0u8; 16];
        getrandom(&mut bytes);
        bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
    };
    drop_tunnel(&state.tunnel);
    let inner = Arc::new(Inner {
        token: token.clone(),
        port,
        alive: AtomicBool::new(true),
        root: Mutex::new(String::new()),
        snapshot: Mutex::new("{}".into()),
        queue: Mutex::new(Vec::new()),
        waiters: Mutex::new(HashMap::new()),
        seq: AtomicU64::new(1),
        ips: Mutex::new(lan_ips()),
        public_url: Mutex::new(String::new()),
        reach: Mutex::new("pending".into()),
        version: Mutex::new(0),
        changed: Condvar::new(),
        app: Some(app),
    });
    *state.inner.lock().unwrap() = Some(inner.clone());
    let published = inner.clone();
    let slot = Arc::clone(&state.tunnel);
    std::thread::spawn(move || serve(listener, inner));
    start_tunnel(port, token, published, slot);
    let guard = state.inner.lock().unwrap();
    Ok(info(guard.as_ref().unwrap()))
}

fn getrandom(buf: &mut [u8]) {
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        if f.read_exact(buf).is_ok() { return; }
    }
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(1);
    for (i, b) in buf.iter_mut().enumerate() {
        *b = ((t >> ((i % 8) * 8)) as u8).wrapping_add(i as u8);
    }
}

fn info(inner: &Inner) -> RemoteInfo {
    let ips = inner.ips.lock().unwrap().clone();
    let public = inner.public_url.lock().unwrap().clone();
    let reach = inner.reach.lock().unwrap().clone();
    let mut urls = Vec::new();
    if !public.is_empty() {
        urls.push(public);
    }
    urls.extend(ips.iter().map(|ip| format!("http://{ip}:{}/?t={}", inner.port, inner.token)));
    RemoteInfo { token: inner.token.clone(), port: inner.port, ips, urls, reach }
}

#[tauri::command]
pub fn remote_link(state: tauri::State<Remote>) -> Result<RemoteInfo, String> {
    let guard = state.inner.lock().unwrap();
    let Some(inner) = guard.as_ref() else { return Err("sin sesión".into()) };
    if !inner.alive.load(Ordering::SeqCst) { return Err("sin sesión".into()); }
    Ok(info(inner))
}

#[tauri::command]
pub fn remote_stop(state: tauri::State<Remote>) -> Result<(), String> {
    if let Some(inner) = state.inner.lock().unwrap().take() {
        inner.alive.store(false, Ordering::SeqCst);
        inner.bump(); // live phones' event streams end
        let _ = TcpStream::connect(("127.0.0.1", inner.port));
    }
    drop_tunnel(&state.tunnel);
    Ok(())
}

#[tauri::command]
pub fn remote_publish(state: tauri::State<Remote>, snapshot: String, root: String) -> Result<(), String> {
    let guard = state.inner.lock().unwrap();
    let Some(inner) = guard.as_ref() else { return Ok(()) };
    if snapshot.len() > 512 * 1024 { return Err("Estado demasiado grande".into()); }
    *inner.root.lock().unwrap() = root;
    let mut cur = inner.snapshot.lock().unwrap();
    if *cur != snapshot {
        *cur = snapshot;
        drop(cur);
        inner.bump(); // pushed to live phones right away
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Taken {
    id: u64,
    kind: String,
    text: String,
    extra: String,
}

#[tauri::command]
pub fn remote_take(state: tauri::State<Remote>) -> Result<Vec<Taken>, String> {
    let guard = state.inner.lock().unwrap();
    let Some(inner) = guard.as_ref() else { return Ok(vec![]) };
    let jobs: Vec<Job> = std::mem::take(&mut *inner.queue.lock().unwrap());
    Ok(jobs.into_iter().map(|j| Taken { id: j.id, kind: j.kind, text: j.text, extra: j.extra }).collect())
}

#[tauri::command]
pub fn remote_answer(state: tauri::State<Remote>, id: u64, body: String) -> Result<(), String> {
    let guard = state.inner.lock().unwrap();
    let Some(inner) = guard.as_ref() else { return Ok(()) };
    if let Some(tx) = inner.waiters.lock().unwrap().remove(&id) {
        let _ = tx.send(body);
    }
    Ok(())
}

fn serve(listener: TcpListener, inner: Arc<Inner>) {
    let _ = listener.set_nonblocking(false);
    while inner.alive.load(Ordering::SeqCst) {
        let Ok((sock, _)) = listener.accept() else { break };
        if !inner.alive.load(Ordering::SeqCst) { break; }
        let inner = inner.clone();
        std::thread::spawn(move || {
            let _ = handle(sock, &inner);
        });
    }
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

/// Headers may arrive in several packets. Tunnels often deliver the body as chunked
/// encoding and without Content-Length; a single read then drops the action.
fn read_request(sock: &mut TcpStream) -> std::io::Result<(String, Vec<u8>)> {
    let mut buf = Vec::with_capacity(1024);
    let mut tmp = [0u8; 4096];
    let split = loop {
        if let Some(i) = find_header_end(&buf) { break i; }
        if buf.len() > 65_536 {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "headers"));
        }
        let n = sock.read(&mut tmp)?;
        if n == 0 {
            return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "eof"));
        }
        buf.extend_from_slice(&tmp[..n]);
    };
    let head = String::from_utf8_lossy(&buf[..split]).into_owned();
    let mut rest = buf[split + 4..].to_vec();
    let headers = head.lines().skip(1).collect::<Vec<_>>().join("\n");
    if header(&headers, "expect").unwrap_or("").to_ascii_lowercase().contains("100-continue") && rest.is_empty() {
        let _ = sock.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
        let _ = sock.flush();
    }
    let chunked = header(&headers, "transfer-encoding").unwrap_or("").to_ascii_lowercase().contains("chunked");
    let body = if chunked {
        read_chunked(sock, &mut rest)?
    } else {
        let len = header(&headers, "content-length").and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
        if len == 0 {
            rest
        } else {
            while rest.len() < len {
                if rest.len() > MAX_SERVE as usize { break; }
                let n = sock.read(&mut tmp)?;
                if n == 0 { break; }
                rest.extend_from_slice(&tmp[..n]);
            }
            if rest.len() > len { rest.truncate(len); }
            rest
        }
    };
    Ok((head, body))
}

fn read_crlf_line(sock: &mut TcpStream, pending: &mut Vec<u8>, tmp: &mut [u8]) -> std::io::Result<String> {
    loop {
        if let Some(i) = pending.windows(2).position(|w| w == b"\r\n") {
            let line = String::from_utf8_lossy(&pending[..i]).into_owned();
            pending.drain(..i + 2);
            return Ok(line);
        }
        if pending.len() > 8192 {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "line"));
        }
        let n = sock.read(tmp)?;
        if n == 0 { return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "line")); }
        pending.extend_from_slice(&tmp[..n]);
    }
}

fn read_chunked(sock: &mut TcpStream, pending: &mut Vec<u8>) -> std::io::Result<Vec<u8>> {
    let mut out = Vec::new();
    let mut tmp = [0u8; 8192];
    loop {
        let line = read_crlf_line(sock, pending, &mut tmp)?;
        let hex = line.split(';').next().unwrap_or("").trim();
        if hex.is_empty() { continue; }
        let size = usize::from_str_radix(hex, 16).map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "chunk"))?;
        if size == 0 { break; }
        if out.len().saturating_add(size) > MAX_SERVE as usize {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "big"));
        }
        while pending.len() < size {
            let n = sock.read(&mut tmp)?;
            if n == 0 { return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "chunk")); }
            pending.extend_from_slice(&tmp[..n]);
        }
        out.extend_from_slice(&pending[..size]);
        pending.drain(..size);
        while pending.len() < 2 {
            let n = sock.read(&mut tmp)?;
            if n == 0 { break; }
            pending.extend_from_slice(&tmp[..n]);
        }
        if pending.len() >= 2 && pending[0] == b'\r' && pending[1] == b'\n' {
            pending.drain(..2);
        }
    }
    Ok(out)
}

fn handle(mut sock: TcpStream, inner: &Inner) -> std::io::Result<()> {
    let _ = sock.set_read_timeout(Some(Duration::from_secs(60)));
    let _ = sock.set_write_timeout(Some(Duration::from_secs(60)));
    let (head, body) = match read_request(&mut sock) {
        Ok(v) => v,
        Err(_) => {
            json_msg(&mut sock, 400, "Petición incompleta");
            return Ok(());
        }
    };
    let mut lines = head.lines();
    let Some(req) = lines.next() else { return Ok(()) };
    let mut parts = req.split(' ');
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/").to_string();
    let headers: String = lines.collect::<Vec<_>>().join("\n");
    let path = target.split('?').next().unwrap_or("/");
    let upload = method == "POST" && path == "/api/upload";
    let cap = if upload { MAX_FILE as usize } else { 32 * 1024 };
    if method == "OPTIONS" {
        let allow = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: authorization, content-type\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let _ = sock.write_all(allow.as_bytes());
        let _ = sock.flush();
        return Ok(());
    }
    if !upload && body.len() > cap {
        json_msg(&mut sock, 413, "Petición demasiado grande");
        return Ok(());
    }
    if upload && body.len() > MAX_FILE as usize {
        json_msg(&mut sock, 413, "Archivo demasiado grande");
        return Ok(());
    }
    let auth = header(&headers, "authorization").and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    let tok = if auth.is_empty() { query_token(&target) } else { auth.to_string() };
    if path == "/" && method == "GET" {
        if !token_ok(&tok, &inner.token) {
            respond(&mut sock, 401, "text/html; charset=utf-8", b"<!doctype html><meta charset=utf-8><body style=background:#000;color:#fff;font-family:sans-serif;padding:32px>Abre el enlace del codigo QR de Lemon Studio.</body>");
            return Ok(());
        }
        let page = PAGE.replace("{{TOKEN}}", &inner.token);
        respond(&mut sock, 200, "text/html; charset=utf-8", page.as_bytes());
        return Ok(());
    }
    if !token_ok(&tok, &inner.token) {
        json_msg(&mut sock, 401, "Sesión no válida");
        return Ok(());
    }
    match (method, path) {
        ("GET", "/api/state") => {
            let snap = inner.snapshot.lock().unwrap().clone();
            let public = inner.public_url.lock().unwrap().clone();
            let body = attach_public(&snap, &public);
            respond(&mut sock, 200, "application/json", body.as_bytes());
        }
        ("GET", "/api/events") => events(&mut sock, inner),
        ("GET", "/api/file") => serve_file(&mut sock, inner, &target),
        ("POST", "/api/upload") => save_upload(&mut sock, inner, &target, &body),
        ("POST", "/api/act") => act(&mut sock, inner, &target, &body),
        _ => json_msg(&mut sock, 404, "No encontrado"),
    }
    Ok(())
}

fn field<'a>(v: &'a serde_json::Value, key: &str, target: &str) -> String {
    let from_body = v.get(key).and_then(|t| t.as_str()).unwrap_or("");
    if !from_body.is_empty() { return from_body.to_string(); }
    urlencoding_decode(&query_one(target, key)).unwrap_or_default()
}

fn act(sock: &mut TcpStream, inner: &Inner, target: &str, body: &[u8]) {
    let v: serde_json::Value = serde_json::from_slice(body).unwrap_or(serde_json::json!({}));
    let kind = field(&v, "kind", target);
    if kind.is_empty() || kind.len() > 32 {
        json_msg(sock, 400, "Petición incompleta");
        return;
    }
    let text: String = field(&v, "text", target).chars().take(4000).collect();
    let extra: String = field(&v, "extra", target).chars().take(4000).collect();
    let id = inner.seq.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = mpsc::channel();
    inner.waiters.lock().unwrap().insert(id, tx);
    inner.queue.lock().unwrap().push(Job { id, kind, text, extra });
    // Run it now instead of at the desktop's next pump.
    if let Some(app) = &inner.app {
        let _ = app.emit("remote-job", ());
    }
    match rx.recv_timeout(Duration::from_secs(12)) {
        Ok(body) => respond(sock, 200, "application/json", body.as_bytes()),
        Err(_) => {
            inner.waiters.lock().unwrap().remove(&id);
            respond(sock, 504, "application/json", b"{\"ok\":false,\"error\":\"sin respuesta\"}");
        }
    }
}

static UPLOADS: AtomicU64 = AtomicU64::new(1);

fn query_one(target: &str, key: &str) -> String {
    let prefix = format!("{key}=");
    target.split('?').nth(1).unwrap_or("").split('&').find_map(|p| p.strip_prefix(&prefix)).unwrap_or("").to_string()
}

fn safe_upload_name(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("archivo");
    let mut out = String::new();
    for c in base.chars().take(60) {
        if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') { out.push(c); } else { out.push('_'); }
    }
    let out = out.trim().trim_start_matches('.').to_string();
    if out.is_empty() { "archivo.bin".into() } else { out }
}

fn json_msg(sock: &mut TcpStream, code: u16, error: &str) {
    let body = serde_json::json!({ "ok": false, "error": error }).to_string();
    respond(sock, code, "application/json", body.as_bytes());
}

fn save_upload(sock: &mut TcpStream, inner: &Inner, target: &str, body: &[u8]) {
    if body.is_empty() {
        json_msg(sock, 400, "Archivo vacío");
        return;
    }
    let root = inner.root.lock().unwrap().clone();
    if root.is_empty() {
        json_msg(sock, 409, "Abre un proyecto");
        return;
    }
    let raw = urlencoding_decode(&query_one(target, "n")).unwrap_or_else(|| "archivo.bin".into());
    let name = safe_upload_name(&raw);
    let id = format!(
        "{:x}{:x}",
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0),
        UPLOADS.fetch_add(1, Ordering::Relaxed),
    );
    let file = format!("{id}-{name}");
    let dir = Path::new(&root).join(".godot").join("lemon-attachments");
    if std::fs::create_dir_all(&dir).is_err() || std::fs::write(dir.join(&file), body).is_err() {
        json_msg(sock, 500, "No se pudo guardar");
        return;
    }
    let payload = serde_json::json!({ "ok": true, "path": format!(".godot/lemon-attachments/{file}"), "name": name });
    respond(sock, 200, "application/json", payload.to_string().as_bytes());
}

fn b64url_decode(s: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    let mut t = s.replace('-', "+").replace('_', "/");
    while t.len() % 4 != 0 { t.push('='); }
    base64::engine::general_purpose::STANDARD.decode(t).ok()
}

fn file_rel(target: &str) -> Option<String> {
    let b = query_one(target, "b");
    if !b.is_empty() {
        return String::from_utf8(b64url_decode(&b)?).ok();
    }
    let rel = query_one(target, "p");
    if rel.is_empty() { return None; }
    urlencoding_decode(&rel)
}

fn serve_file(sock: &mut TcpStream, inner: &Inner, target: &str) {
    let Some(rel) = file_rel(target) else {
        json_msg(sock, 400, "Ruta no válida");
        return;
    };
    let root = inner.root.lock().unwrap().clone();
    let Some(path) = safe_file(Path::new(&root), &rel) else {
        json_msg(sock, 404, "No se pudo abrir");
        return;
    };
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(_) => { json_msg(sock, 404, "No se pudo abrir"); return; }
    };
    let ctype = mime(path.extension().and_then(|e| e.to_str()).unwrap_or(""));
    respond(sock, 200, ctype, &bytes);
}

fn safe_file(root: &Path, rel: &str) -> Option<PathBuf> {
    if root.as_os_str().is_empty() || rel.is_empty() || rel.contains("..") || rel.starts_with('/') || rel.contains('\\') {
        return None;
    }
    let ext = rel.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg" | "heic" | "heif" | "mp4" | "webm" | "mov" | "m4v" | "mp3" | "wav" | "ogg" | "m4a") {
        return None;
    }
    let path = root.join(rel);
    let canon = path.canonicalize().ok()?;
    let rootc = root.canonicalize().ok()?;
    if !canon.starts_with(&rootc) { return None; }
    let meta = canon.metadata().ok()?;
    if !meta.is_file() || meta.len() > MAX_SERVE { return None; }
    Some(canon)
}

fn mime(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "heic" => "image/heic",
        "heif" => "image/heif",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        _ => "application/octet-stream",
    }
}

fn urlencoding_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok()?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 2;
            }
            b'%' => return None,
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8(out).ok()
}

fn respond(sock: &mut TcpStream, code: u16, ctype: &str, body: &[u8]) {
    let reason = match code { 200 => "OK", 400 => "Bad Request", 401 => "Unauthorized", 404 => "Not Found", 409 => "Conflict", 413 => "Too Large", 500 => "Error", 504 => "Timeout", _ => "Error" };
    let head = format!("HTTP/1.1 {code} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n", body.len());
    let _ = sock.write_all(head.as_bytes());
    let _ = sock.write_all(body);
    let _ = sock.flush();
}

/** One Server-Sent Events message; every line of the payload gets its own `data:` prefix. */
fn sse_frame(payload: &str) -> String {
    let mut out = String::with_capacity(payload.len() + 16);
    for line in payload.split('\n') {
        out.push_str("data: ");
        out.push_str(line.trim_end_matches('\r'));
        out.push('\n');
    }
    out.push('\n');
    out
}

/// Live state stream for the phone: the current snapshot at once, then every change the moment
/// the desktop publishes it, plus a keep-alive comment so tunnels don't drop the idle stream.
fn events(sock: &mut TcpStream, inner: &Inner) {
    let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-cache, no-transform\r\nX-Accel-Buffering: no\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
    if sock.write_all(head.as_bytes()).is_err() { return; }
    let _ = sock.set_nodelay(true);
    // Ask the browser to come back quickly if the stream drops.
    if sock.write_all(b"retry: 1000\n\n").is_err() { return; }
    let mut seen = u64::MAX;
    while inner.alive.load(Ordering::SeqCst) {
        let current = *inner.version.lock().unwrap();
        if current != seen {
            seen = current;
            let snap = inner.snapshot.lock().unwrap().clone();
            let public = inner.public_url.lock().unwrap().clone();
            if sock.write_all(sse_frame(&attach_public(&snap, &public)).as_bytes()).is_err() || sock.flush().is_err() { return; }
            continue;
        }
        let guard = inner.version.lock().unwrap();
        let (guard, timeout) = inner.changed.wait_timeout_while(guard, Duration::from_secs(15), |v| *v == seen).unwrap();
        drop(guard);
        if timeout.timed_out() && (sock.write_all(b"event: ping\ndata: 1\n\n").is_err() || sock.flush().is_err()) { return; }
    }
}

fn attach_public(snapshot: &str, public: &str) -> String {
    if public.is_empty() { return snapshot.to_string(); }
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(snapshot) else { return snapshot.to_string(); };
    let Some(obj) = value.as_object_mut() else { return snapshot.to_string(); };
    obj.insert("publicUrl".into(), serde_json::Value::String(public.to_string()));
    value.to_string()
}

/// First https address in an ssh banner. Skips the tunnel service's own site.
fn public_url(line: &str) -> Option<String> {
    for word in line.split_whitespace() {
        let w = word.trim_matches(|c: char| matches!(c, ',' | '"' | '\'' | ')' | '(' | '<' | '>'));
        if w.starts_with("https://") && w.contains('.') && !w.contains("localhost.run") && !w.contains("pinggy.io") {
            return Some(w.trim_end_matches('/').to_string());
        }
    }
    None
}

fn page_of(base: &str, token: &str) -> String {
    let host = base.strip_prefix("https://").unwrap_or(base).split('/').next().unwrap_or(base);
    format!("https://{host}/?t={token}")
}

fn drop_tunnel(slot: &Mutex<Option<Child>>) {
    if let Some(mut child) = slot.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn spawn_ssh(remote: &str, ssh_port: &str, target: &str) -> Option<Child> {
    let known = if cfg!(windows) { "NUL" } else { "/dev/null" };
    let mut cmd = Command::new("ssh");
    cmd.arg("-o").arg("BatchMode=yes")
        .arg("-o").arg("StrictHostKeyChecking=no")
        .arg("-o").arg(format!("UserKnownHostsFile={known}"))
        .arg("-o").arg(format!("GlobalKnownHostsFile={known}"))
        .arg("-o").arg("IdentitiesOnly=yes")
        .arg("-o").arg("ExitOnForwardFailure=yes")
        .arg("-o").arg("ServerAliveInterval=20")
        .arg("-o").arg("ConnectTimeout=8")
        .arg("-o").arg("LogLevel=ERROR")
        .arg("-T");
    if !ssh_port.is_empty() {
        cmd.arg("-p").arg(ssh_port);
    }
    cmd.arg("-R").arg(remote).arg(target).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().ok()
}

fn watch_pipe<R: Read + Send + 'static>(pipe: R, tx: Sender<String>) {
    std::thread::spawn(move || {
        let mut line = String::new();
        let mut reader = BufReader::new(pipe);
        while reader.read_line(&mut line).unwrap_or(0) > 0 {
            if let Some(url) = public_url(&line) {
                let _ = tx.send(url);
            }
            line.clear();
        }
    });
}

fn start_tunnel(port: u16, token: String, inner: Arc<Inner>, slot: Arc<Mutex<Option<Child>>>) {
    std::thread::spawn(move || {
        let local = format!("80:127.0.0.1:{port}");
        let any = format!("0:127.0.0.1:{port}");
        let attempts = [(local.as_str(), "", "nokey@localhost.run"), (any.as_str(), "443", "nokey@free.pinggy.io")];
        for (remote, ssh_port, target) in attempts {
            if !inner.alive.load(Ordering::SeqCst) { return; }
            let Some(mut child) = spawn_ssh(remote, ssh_port, target) else { continue };
            let (tx, rx) = mpsc::channel();
            if let Some(out) = child.stdout.take() { watch_pipe(out, tx.clone()); }
            if let Some(err) = child.stderr.take() { watch_pipe(err, tx); }
            *slot.lock().unwrap() = Some(child);
            let found = rx.recv_timeout(Duration::from_secs(14)).ok();
            if !inner.alive.load(Ordering::SeqCst) {
                drop_tunnel(&slot);
                return;
            }
            if let Some(url) = found {
                *inner.public_url.lock().unwrap() = page_of(&url, &token);
                *inner.reach.lock().unwrap() = "public".into();
                inner.bump(); // phones learn the public address at once
                return;
            }
            drop_tunnel(&slot);
        }
        if inner.public_url.lock().unwrap().is_empty() {
            *inner.reach.lock().unwrap() = "lan".into();
        }
    });
}

#[cfg(test)]
mod tunnel_tests {
    use super::{attach_public, page_of, public_url, safe_upload_name, sse_frame};

    #[test]
    fn tunnel_url_skips_the_service_site() {
        assert_eq!(public_url("https://abcd1234.lhr.life tunneled").as_deref(), Some("https://abcd1234.lhr.life"));
        assert_eq!(
            public_url("abcd.app.lhr.life tunneled with tls termination, https://abcd.app.lhr.life").as_deref(),
            Some("https://abcd.app.lhr.life"),
        );
        assert!(public_url("see https://admin.localhost.run/").is_none());
        assert_eq!(public_url("https://fakqxz.a.pinggy.link").as_deref(), Some("https://fakqxz.a.pinggy.link"));
        assert!(public_url("see https://localhost.run/docs").is_none());
        assert_eq!(page_of("https://abcd1234.lhr.life", "ab"), "https://abcd1234.lhr.life/?t=ab");
    }

    #[test]
    fn state_gains_public_url() {
        let s = attach_public(r#"{"project":"x"}"#, "https://a.lhr.life/?t=ab");
        let v: serde_json::Value = serde_json::from_str(&s).unwrap();
        assert_eq!(v["project"], "x");
        assert_eq!(v["publicUrl"], "https://a.lhr.life/?t=ab");
    }

    #[test]
    fn sse_frames_each_line() {
        assert_eq!(sse_frame("{\"a\":1}"), "data: {\"a\":1}\n\n");
        assert_eq!(sse_frame("a\r\nb"), "data: a\ndata: b\n\n");
    }

    #[test]
    fn upload_name_strips_a_path() {
        assert_eq!(safe_upload_name("../a/foto.png"), "foto.png");
        assert_eq!(safe_upload_name(".."), "archivo.bin");
        assert_eq!(safe_upload_name("mi foto (1).png"), "mi foto _1_.png");
    }

    use std::collections::HashMap;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::atomic::{AtomicBool, AtomicU64};
    use std::sync::{Arc, Condvar, Mutex};
    use std::time::Duration;
    use super::{file_rel, handle, Inner};

    fn b64url(s: &str) -> String {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD
            .encode(s.as_bytes())
            .replace('+', "-")
            .replace('/', "_")
            .trim_end_matches('=')
            .to_string()
    }

    #[test]
    fn file_query_keeps_nested_paths() {
        let b = b64url("art/hero.png");
        assert_eq!(file_rel(&format!("/api/file?b={b}")).as_deref(), Some("art/hero.png"));
        assert_eq!(file_rel("/api/file?p=art%2Fhero.png").as_deref(), Some("art/hero.png"));
    }

    fn inner_at(root: &str) -> Arc<Inner> {
        Arc::new(Inner {
            token: "tok".into(),
            port: 0,
            alive: AtomicBool::new(true),
            root: Mutex::new(root.into()),
            snapshot: Mutex::new("{}".into()),
            queue: Mutex::new(Vec::new()),
            waiters: Mutex::new(HashMap::new()),
            seq: AtomicU64::new(1),
            ips: Mutex::new(Vec::new()),
            public_url: Mutex::new(String::new()),
            reach: Mutex::new("lan".into()),
            version: Mutex::new(0),
            changed: Condvar::new(),
            app: None,
        })
    }

    fn answer(inner: &Arc<Inner>) {
        let inner = inner.clone();
        std::thread::spawn(move || {
            let start = std::time::Instant::now();
            while start.elapsed() < Duration::from_secs(15) {
                let jobs = std::mem::take(&mut *inner.queue.lock().unwrap());
                for job in jobs {
                    if let Some(tx) = inner.waiters.lock().unwrap().remove(&job.id) {
                        let _ = tx.send(format!("{{\"ok\":true,\"kind\":\"{}\",\"extra\":\"{}\"}}", job.kind, job.extra));
                    }
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        });
    }

    fn http(inner: &Arc<Inner>, write: impl FnOnce(&mut TcpStream)) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let held = inner.clone();
        std::thread::spawn(move || {
            let (sock, _) = listener.accept().unwrap();
            let _ = handle(sock, &held);
        });
        let mut client = TcpStream::connect(("127.0.0.1", port)).unwrap();
        client.set_nodelay(true).ok();
        client.set_read_timeout(Some(Duration::from_secs(4))).ok();
        write(&mut client);
        let mut buf = Vec::new();
        let _ = client.read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).into_owned()
    }

    #[test]
    fn phone_post_and_file_survive_a_tunnel() {
        let dir = std::env::temp_dir().join(format!("lemon-remote-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("art")).unwrap();
        std::fs::write(dir.join("art").join("x.png"), b"PNGDATA").unwrap();
        let inner = inner_at(&dir.to_string_lossy());
        answer(&inner);

        let split = http(&inner, |sock| {
            sock.write_all(b"POST /api/act?kind=session HTTP/1.1\r\nHost: t\r\nContent-Length: 2\r\nAuthoriz").unwrap();
            sock.flush().unwrap();
            std::thread::sleep(Duration::from_millis(40));
            sock.write_all(b"ation: Bearer tok\r\n\r\n{}").unwrap();
        });
        assert!(split.contains("\"ok\":true") && split.contains("session"), "{split}");

        let body = "{\"kind\":\"thread\",\"extra\":\"abc\"}";
        let chunked = http(&inner, |sock| {
            let req = format!(
                "POST /api/act HTTP/1.1\r\nHost: t\r\nTransfer-Encoding: chunked\r\nAuthorization: Bearer tok\r\n\r\n{:x}\r\n{body}\r\n0\r\n\r\n",
                body.len()
            );
            sock.write_all(req.as_bytes()).unwrap();
        });
        assert!(chunked.contains("\"kind\":\"thread\"") && chunked.contains("abc"), "{chunked}");

        let query = http(&inner, |sock| {
            sock.write_all(b"POST /api/act?kind=session&extra=s1 HTTP/1.1\r\nHost: t\r\nContent-Length: 0\r\nAuthorization: Bearer tok\r\n\r\n").unwrap();
        });
        assert!(query.contains("session") && query.contains("s1"), "{query}");

        let b = b64url("art/x.png");
        let file = http(&inner, |sock| {
            let req = format!("GET /api/file?t=tok&b={b} HTTP/1.1\r\nHost: t\r\nConnection: close\r\n\r\n");
            sock.write_all(req.as_bytes()).unwrap();
        });
        assert!(file.contains("image/png") && file.contains("PNGDATA"), "{file}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
