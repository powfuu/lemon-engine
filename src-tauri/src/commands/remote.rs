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
const LOGO: &[u8] = include_bytes!("../../resources/logo.webp");
const MAX_FILE: u64 = 8 * 1024 * 1024;
const MAX_SERVE: u64 = 20 * 1024 * 1024;
const GAME_MAX: u64 = 256 * 1024 * 1024;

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
    /// The phone's embedded terminal: one PTY, driven by whichever ws is latest.
    pty: crate::terminal::PtyManager,
    pty_id: Mutex<Option<u32>>,
    /// The current ws writer channel the PTY output flows to, tagged with the claiming ws epoch
    /// (last ws wins; on exit a ws clears this only if the tag is still its own).
    term_tx: Mutex<Option<(u64, Sender<Vec<u8>>)>>,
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
    /// Holds a power assertion (caffeinate) so the Mac stays reachable while a session is live.
    awake: Mutex<Option<Child>>,
}

impl Default for Remote {
    fn default() -> Self {
        Self { inner: Mutex::new(None), tunnel: Arc::new(Mutex::new(None)), awake: Mutex::new(None) }
    }
}

/// Keep the machine awake and reachable for the whole remote session (idle + disk + system sleep).
/// Returns the assertion holder; dropping/killing it releases the assertion.
fn keep_awake() -> Option<Child> {
    #[cfg(target_os = "macos")]
    {
        return Command::new("caffeinate")
            .arg("-i").arg("-m").arg("-s")
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn()
            .ok();
    }
    #[allow(unreachable_code)]
    None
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
        pty: {
            use tauri::Manager;
            app.state::<crate::terminal::PtyManager>().inner().clone()
        },
        pty_id: Mutex::new(None),
        term_tx: Mutex::new(None),
        app: Some(app),
    });
    *state.inner.lock().unwrap() = Some(inner.clone());
    let published = inner.clone();
    let slot = Arc::clone(&state.tunnel);
    std::thread::spawn(move || serve(listener, inner));
    start_tunnel(port, token, published, slot);
    *state.awake.lock().unwrap() = keep_awake(); // don't let the Mac doze off mid-session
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
        if let Some(id) = inner.pty_id.lock().unwrap().take() {
            let _ = inner.pty.kill(id); // kill_all on app exit reaps the rest
        }
        inner.bump(); // live phones' event streams end
        let _ = TcpStream::connect(("127.0.0.1", inner.port));
    }
    drop_tunnel(&state.tunnel);
    drop_tunnel(&state.awake); // release the keep-awake assertion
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

fn handle(mut sock: TcpStream, inner: &Arc<Inner>) -> std::io::Result<()> {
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
    if path == "/logo.webp" && method == "GET" {
        respond(&mut sock, 200, "image/webp", LOGO);
        return Ok(());
    }
    if path == "/" && method == "GET" {
        if !token_ok(&tok, &inner.token) {
            respond(&mut sock, 401, "text/html; charset=utf-8", b"<!doctype html><meta charset=utf-8><body style=background:#000;color:#fff;font-family:sans-serif;padding:32px>Abre el enlace del codigo QR de Lemon Studio.</body>");
            return Ok(());
        }
        let page = PAGE.replace("{{TOKEN}}", &inner.token);
        respond(&mut sock, 200, "text/html; charset=utf-8", page.as_bytes());
        return Ok(());
    }
    // The game export loads sub-resources (wasm/pck/js) relative and WITHOUT the token: index.html
    // arrives with ?t= (authorized) and sets a cookie; serve_game accepts ?t= or that cookie. So it
    // must run BEFORE the global token gate below.
    if method == "GET" && path.starts_with("/api/game/") {
        let cookie_ok = header(&headers, "cookie")
            .map(|c| c.split(';').any(|p| p.trim().strip_prefix("lemon_game=").is_some_and(|v| token_ok(v, &inner.token))))
            .unwrap_or(false);
        if !token_ok(&tok, &inner.token) && !cookie_ok {
            json_msg(&mut sock, 401, "Sesión no válida");
            return Ok(());
        }
        serve_game(&mut sock, inner, path, token_ok(&tok, &inner.token));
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
        ("GET", "/ws") => ws_session(&mut sock, inner, &headers),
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

/// Serves the Godot web export from app_cache_dir/web/<hash>/<rel>. Mirrors serve_file but WITHOUT
/// the extension whitelist (must allow wasm/pck/js/worklet.js) and WITHOUT COOP/COEP (export is
/// monohilo, no cross-origin isolation). `.wasm` MUST be application/wasm or instantiateStreaming
/// black-screens. `is_index` means this response seeds the sub-resource cookie.
fn serve_game(sock: &mut TcpStream, inner: &Inner, path: &str, has_token: bool) {
    use tauri::Manager;
    // /api/game/<hash>/<rel...>
    let mut it = path.strip_prefix("/api/game/").unwrap_or("").splitn(2, '/');
    let hash = it.next().unwrap_or("");
    let rel = it.next().unwrap_or("");
    if hash.is_empty() || !hash.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()) {
        json_msg(sock, 404, "No encontrado");
        return;
    }
    let Some(app) = inner.app.as_ref() else { json_msg(sock, 404, "No encontrado"); return; };
    let Ok(cache) = app.path().app_cache_dir() else { json_msg(sock, 404, "No encontrado"); return; };
    let base = cache.join("web").join(hash);
    let rel = if rel.is_empty() { "index.html" } else { rel };
    // Resolve with canonicalize + starts_with(base) (same confinement as safe_file), no ext whitelist.
    if rel.contains("..") || rel.starts_with('/') || rel.contains('\\') {
        json_msg(sock, 404, "No encontrado");
        return;
    }
    let (Ok(rootc), Ok(canon)) = (base.canonicalize(), base.join(rel).canonicalize()) else {
        json_msg(sock, 404, "No se pudo abrir");
        return;
    };
    if !canon.starts_with(&rootc) {
        json_msg(sock, 404, "No se pudo abrir");
        return;
    }
    let Ok(meta) = canon.metadata() else { json_msg(sock, 404, "No se pudo abrir"); return; };
    if !meta.is_file() {
        json_msg(sock, 404, "No se pudo abrir");
        return;
    }
    if meta.len() > GAME_MAX {
        json_msg(sock, 413, "Demasiado grande");
        return;
    }
    let bytes = match std::fs::read(&canon) {
        Ok(b) => b,
        Err(_) => { json_msg(sock, 404, "No se pudo abrir"); return; }
    };
    let ctype = crate::protocol::mime(canon.extension().and_then(|e| e.to_str()).unwrap_or(""));
    // Only the index.html first load carries ?t=; seed a cookie so relative sub-resources authorize.
    let is_index = rel == "index.html" && has_token;
    let extra = if is_index {
        format!("Set-Cookie: lemon_game={}; Path=/api/game; SameSite=None; Secure\r\n", inner.token)
    } else {
        String::new()
    };
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n{extra}Connection: close\r\n\r\n",
        bytes.len()
    );
    let _ = sock.write_all(head.as_bytes());
    let _ = sock.write_all(&bytes);
    let _ = sock.flush();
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

// ── WebSocket (RFC 6455): one persistent two-way channel. Replaces SSE + long-poll + /api/act
// so state lands the instant it changes and actions skip a fresh HTTP round-trip each time. ──
fn ws_accept(key: &str) -> String {
    use base64::Engine;
    use sha1::{Digest, Sha1};
    let mut h = Sha1::new();
    h.update(key.as_bytes());
    h.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
    base64::engine::general_purpose::STANDARD.encode(h.finalize())
}

/// A server→client frame (never masked). opcode 0x1 text, 0x8 close, 0x9 ping, 0xA pong.
fn ws_frame(opcode: u8, payload: &[u8]) -> Vec<u8> {
    let mut f = Vec::with_capacity(payload.len() + 10);
    f.push(0x80 | opcode);
    let n = payload.len();
    if n < 126 {
        f.push(n as u8);
    } else if n <= 65535 {
        f.push(126);
        f.extend_from_slice(&(n as u16).to_be_bytes());
    } else {
        f.push(127);
        f.extend_from_slice(&(n as u64).to_be_bytes());
    }
    f.extend_from_slice(payload);
    f
}

/// Read one client frame (client→server is always masked). Returns (opcode, payload).
fn ws_read(sock: &mut TcpStream) -> std::io::Result<(u8, Vec<u8>)> {
    let mut h = [0u8; 2];
    sock.read_exact(&mut h)?;
    let opcode = h[0] & 0x0f;
    let masked = h[1] & 0x80 != 0;
    let mut len = (h[1] & 0x7f) as usize;
    if len == 126 {
        let mut e = [0u8; 2];
        sock.read_exact(&mut e)?;
        len = u16::from_be_bytes(e) as usize;
    } else if len == 127 {
        let mut e = [0u8; 8];
        sock.read_exact(&mut e)?;
        len = u64::from_be_bytes(e) as usize;
    }
    if len > 2_000_000 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "ws frame"));
    }
    let mut mask = [0u8; 4];
    if masked { sock.read_exact(&mut mask)?; }
    let mut data = vec![0u8; len];
    sock.read_exact(&mut data)?;
    if masked { for i in 0..len { data[i] ^= mask[i & 3]; } }
    Ok((opcode, data))
}

/// Queue a phone action onto the same job pipe the desktop drains, and return the channel that
/// receives the desktop's answer plus the phone's correlation id.
fn ws_enqueue(inner: &Inner, data: &[u8]) -> Option<(i64, u64, mpsc::Receiver<String>)> {
    let v: serde_json::Value = serde_json::from_slice(data).ok()?;
    let kind = v.get("kind")?.as_str()?.to_string();
    if kind.is_empty() || kind.len() > 32 { return None; }
    let cid = v.get("id").and_then(|x| x.as_i64()).unwrap_or(0);
    let text: String = v.get("text").and_then(|x| x.as_str()).unwrap_or("").chars().take(4000).collect();
    let extra: String = v.get("extra").and_then(|x| x.as_str()).unwrap_or("").chars().take(4000).collect();
    let sid = inner.seq.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = mpsc::channel();
    inner.waiters.lock().unwrap().insert(sid, tx);
    inner.queue.lock().unwrap().push(Job { id: sid, kind, text, extra });
    if let Some(app) = &inner.app { let _ = app.emit("remote-job", ()); }
    Some((cid, sid, rx))
}

fn ws_session(sock: &mut TcpStream, inner: &Arc<Inner>, headers: &str) {
    let Some(key) = header(headers, "sec-websocket-key") else {
        json_msg(sock, 400, "WebSocket");
        return;
    };
    let accept = ws_accept(key);
    let resp = format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"
    );
    if sock.write_all(resp.as_bytes()).is_err() || sock.flush().is_err() { return; }
    let _ = sock.set_nodelay(true);
    let _ = sock.set_read_timeout(None);
    let Ok(mut wsock) = sock.try_clone() else { return };
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    // Last ws wins: this session now owns the terminal output. The sink reads term_tx at emit time
    // (via Arc<Inner>), so reconnecting re-points PTY output here transparently.
    let term_epoch = inner.seq.fetch_add(1, Ordering::SeqCst);
    *inner.term_tx.lock().unwrap() = Some((term_epoch, tx.clone()));
    let live = AtomicBool::new(true);
    std::thread::scope(|s| {
        // Writer owns the socket for output; every other thread sends frames through the channel.
        s.spawn(move || {
            while let Ok(frame) = rx.recv() {
                if frame.is_empty() { break; } // close sentinel
                if wsock.write_all(&frame).is_err() || wsock.flush().is_err() { break; }
            }
        });
        // Watcher pushes the snapshot the instant the desktop bumps the version; pings when idle.
        let txw = tx.clone();
        let live_ref = &live;
        s.spawn(move || {
            let mut seen = u64::MAX;
            while inner.alive.load(Ordering::SeqCst) && live_ref.load(Ordering::SeqCst) {
                let current = *inner.version.lock().unwrap();
                if current != seen {
                    seen = current;
                    let snap = inner.snapshot.lock().unwrap().clone();
                    let public = inner.public_url.lock().unwrap().clone();
                    let msg = format!("{{\"t\":\"state\",\"data\":{}}}", attach_public(&snap, &public));
                    if txw.send(ws_frame(0x1, msg.as_bytes())).is_err() { break; }
                    continue;
                }
                let guard = inner.version.lock().unwrap();
                let (g, timeout) = inner
                    .changed
                    .wait_timeout_while(guard, Duration::from_secs(25), |v| *v == seen && live_ref.load(Ordering::SeqCst))
                    .unwrap();
                drop(g);
                if timeout.timed_out() && txw.send(ws_frame(0x9, b"")).is_err() { break; }
            }
        });
        // Reader handles incoming frames on this thread.
        loop {
            match ws_read(sock) {
                Ok((0x1, data)) | Ok((0x0, data)) => {
                    // Two disjoint shapes share /ws: terminal frames carry a 't' field, jobs carry
                    // 'kind'. Peek: terminal is handled inline (out-of-band), jobs go to the pipe.
                    if let Some(t) = serde_json::from_slice::<serde_json::Value>(&data)
                        .ok()
                        .and_then(|v| v.get("t").and_then(|x| x.as_str()).map(str::to_string))
                    {
                        term_handle(inner, &tx, &t, &data);
                        continue;
                    }
                    if let Some((cid, sid, rx)) = ws_enqueue(inner, &data) {
                        let body = rx.recv_timeout(Duration::from_secs(12)).ok();
                        inner.waiters.lock().unwrap().remove(&sid);
                        let body = body.unwrap_or_else(|| "{\"ok\":false,\"error\":\"sin respuesta\"}".into());
                        let msg = format!("{{\"t\":\"ack\",\"id\":{cid},\"body\":{body}}}");
                        if tx.send(ws_frame(0x1, msg.as_bytes())).is_err() { break; }
                    }
                }
                Ok((0x9, data)) => { if tx.send(ws_frame(0xA, &data)).is_err() { break; } }
                Ok((0x8, _)) | Err(_) => break,
                Ok(_) => {}
            }
        }
        live.store(false, Ordering::SeqCst);
        inner.changed.notify_all(); // release the watcher's wait so the scope can join
        let _ = tx.send(Vec::new()); // stop the writer
        // Hand the terminal back only if it's still ours (a newer ws may have claimed it).
        {
            let mut cur = inner.term_tx.lock().unwrap();
            if cur.as_ref().is_some_and(|(e, _)| *e == term_epoch) {
                *cur = None;
            }
        }
    });
}

/// Handle one terminal frame (t = term-open/term-in/term-resize/term-close) inline on the ws.
/// `tx` is this session's writer channel; the PTY sink re-reads inner.term_tx at emit time so a
/// reconnecting phone transparently re-points output.
fn term_handle(inner: &Arc<Inner>, tx: &Sender<Vec<u8>>, t: &str, data: &[u8]) {
    let v: serde_json::Value = serde_json::from_slice(data).unwrap_or(serde_json::json!({}));
    match t {
        "term-open" => {
            // Reuse the running PTY if any; otherwise spawn one against the project root (HOME fallback).
            if inner.pty_id.lock().unwrap().is_some() {
                let id = inner.pty_id.lock().unwrap().unwrap();
                let _ = tx.send(ws_frame(0x1, format!("{{\"t\":\"term-ready\",\"id\":{id}}}").as_bytes()));
                return;
            }
            let cols = v.get("cols").and_then(|x| x.as_u64()).unwrap_or(80) as u16;
            let rows = v.get("rows").and_then(|x| x.as_u64()).unwrap_or(24) as u16;
            let root = inner.root.lock().unwrap().clone();
            let opts = crate::terminal::SpawnOptions {
                program: crate::terminal::default_shell(),
                args: Vec::new(),
                cwd: if root.is_empty() { None } else { Some(root) },
                env: HashMap::new(),
                cols,
                rows,
            };
            // The sink clones the whole Inner so it reads the *current* term_tx at emit time.
            let sink_inner = inner.clone();
            let sink = move |ev: crate::terminal::PtyEvent| {
                let frame = match ev {
                    crate::terminal::PtyEvent::Output(s) => {
                        ws_frame(0x1, serde_json::json!({ "t": "term-out", "d": s }).to_string().as_bytes())
                    }
                    crate::terminal::PtyEvent::Exit { code } => {
                        ws_frame(0x1, serde_json::json!({ "t": "term-exit", "code": code }).to_string().as_bytes())
                    }
                };
                if let Some((_, out)) = sink_inner.term_tx.lock().unwrap().as_ref() {
                    let _ = out.send(frame);
                }
            };
            match inner.pty.spawn_sink(opts, sink) {
                Ok((id, _)) => {
                    *inner.pty_id.lock().unwrap() = Some(id);
                    let _ = tx.send(ws_frame(0x1, format!("{{\"t\":\"term-ready\",\"id\":{id}}}").as_bytes()));
                }
                Err(e) => {
                    let msg = serde_json::json!({ "t": "term-exit", "code": serde_json::Value::Null, "error": e.to_string() });
                    let _ = tx.send(ws_frame(0x1, msg.to_string().as_bytes()));
                }
            }
        }
        "term-in" => {
            if let Some(id) = *inner.pty_id.lock().unwrap() {
                let d: String = v.get("d").and_then(|x| x.as_str()).unwrap_or("").chars().take(8 * 1024).collect();
                let _ = inner.pty.write(id, &d);
            }
        }
        "term-resize" => {
            if let Some(id) = *inner.pty_id.lock().unwrap() {
                let cols = v.get("cols").and_then(|x| x.as_u64()).unwrap_or(80).max(1) as u16;
                let rows = v.get("rows").and_then(|x| x.as_u64()).unwrap_or(24).max(1) as u16;
                let _ = inner.pty.resize(id, cols, rows);
            }
        }
        "term-close" => {
            if let Some(id) = inner.pty_id.lock().unwrap().take() {
                let _ = inner.pty.kill(id);
            }
        }
        _ => {}
    }
}

fn attach_public(snapshot: &str, public: &str) -> String {
    if public.is_empty() { return snapshot.to_string(); }
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(snapshot) else { return snapshot.to_string(); };
    let Some(obj) = value.as_object_mut() else { return snapshot.to_string(); };
    obj.insert("publicUrl".into(), serde_json::Value::String(public.to_string()));
    value.to_string()
}

/// The quick-tunnel address from a cloudflared log line. cloudflared also prints cloudflare.com and
/// github.com links in its banner, so match the tunnel domain exactly — never a generic https URL.
fn public_url(line: &str) -> Option<String> {
    for word in line.split_whitespace() {
        let w = word.trim_matches(|c: char| matches!(c, ',' | '"' | '\'' | ')' | '(' | '<' | '>' | '|'));
        if w.starts_with("https://") && w.contains(".trycloudflare.com") {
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

/// Where the cloudflared binary lives between runs (downloaded once, never asks the user to install).
fn cache_dir() -> PathBuf {
    let base = if cfg!(windows) {
        std::env::var("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|_| std::env::temp_dir())
    } else if cfg!(target_os = "macos") {
        PathBuf::from(std::env::var("HOME").unwrap_or_default()).join("Library/Caches")
    } else {
        std::env::var("XDG_CACHE_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".cache"))
    };
    base.join("LemonStudio")
}

/// The cloudflared release asset for this platform, and whether it ships as a .tgz.
fn cf_asset() -> (&'static str, bool) {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    { return ("cloudflared-darwin-arm64.tgz", true); }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    { return ("cloudflared-darwin-amd64.tgz", true); }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    { return ("cloudflared-linux-arm64", false); }
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    { return ("cloudflared-linux-amd64", false); }
    #[cfg(windows)]
    { return ("cloudflared-windows-amd64.exe", false); }
    #[allow(unreachable_code)]
    { ("cloudflared-linux-amd64", false) }
}

fn curl_to(url: &str, out: &Path) -> bool {
    Command::new("curl").arg("-fsSL").arg("-o").arg(out).arg(url).status().map(|s| s.success()).unwrap_or(false)
}

/// Make sure cloudflared is on disk, downloading it the first time. Returns its path.
fn ensure_cloudflared() -> Option<PathBuf> {
    let dir = cache_dir();
    let _ = std::fs::create_dir_all(&dir);
    let bin = dir.join(if cfg!(windows) { "cloudflared.exe" } else { "cloudflared" });
    if bin.exists() { return Some(bin); }
    let (asset, tgz) = cf_asset();
    let url = format!("https://github.com/cloudflare/cloudflared/releases/latest/download/{asset}");
    if tgz {
        let archive = dir.join("cloudflared.tgz");
        if !curl_to(&url, &archive) { return None; }
        // The tarball holds a single `cloudflared`; the system tar unpacks it (no new crates).
        let ok = Command::new("tar").arg("-xzf").arg(&archive).arg("-C").arg(&dir).status().map(|s| s.success()).unwrap_or(false);
        let _ = std::fs::remove_file(&archive);
        if !ok || !bin.exists() { return None; }
    } else if !curl_to(&url, &bin) {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755));
    }
    Some(bin)
}

fn spawn_cloudflared(bin: &Path, port: u16) -> Option<Child> {
    Command::new(bin)
        .arg("tunnel")
        .arg("--url")
        .arg(format!("http://127.0.0.1:{port}"))
        .arg("--no-autoupdate")
        // Force HTTP/2 (TCP). The default QUIC (UDP 7844) is often blocked/slow and makes the
        // quick tunnel take ~60-80 s to become reachable — with http2 it routes in ~1 s.
        .arg("--protocol").arg("http2")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()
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

/// Block until the running ssh child exits (the tunnel dropped) or the session stops.
fn wait_child(slot: &Mutex<Option<Child>>, inner: &Inner) {
    loop {
        if !inner.alive.load(Ordering::SeqCst) { return; }
        {
            let mut guard = slot.lock().unwrap();
            match guard.as_mut() {
                Some(child) => match child.try_wait() {
                    Ok(Some(_)) | Err(_) => return, // ssh exited
                    Ok(None) => {}                  // still up
                },
                None => return, // stopped from elsewhere
            }
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}

fn start_tunnel(port: u16, token: String, inner: Arc<Inner>, slot: Arc<Mutex<Option<Child>>>) {
    std::thread::spawn(move || {
        // cloudflared (trycloudflare) carries WebSockets reliably from anywhere — unlike the old free
        // ssh tunnels that buffered the stream and dropped. Downloaded once; the user installs nothing.
        let Some(bin) = ensure_cloudflared() else {
            if inner.public_url.lock().unwrap().is_empty() {
                *inner.reach.lock().unwrap() = "lan".into(); // no tunnel available; LAN still works
            }
            return;
        };
        while inner.alive.load(Ordering::SeqCst) {
            let Some(mut child) = spawn_cloudflared(&bin, port) else {
                std::thread::sleep(Duration::from_secs(4));
                continue;
            };
            let (tx, rx) = mpsc::channel();
            if let Some(out) = child.stdout.take() { watch_pipe(out, tx.clone()); }
            if let Some(err) = child.stderr.take() { watch_pipe(err, tx); }
            *slot.lock().unwrap() = Some(child);
            // cloudflared negotiates and prints the https URL within a few seconds.
            let found = rx.recv_timeout(Duration::from_secs(25)).ok();
            if !inner.alive.load(Ordering::SeqCst) {
                drop_tunnel(&slot);
                return;
            }
            if let Some(url) = found {
                *inner.public_url.lock().unwrap() = page_of(&url, &token);
                *inner.reach.lock().unwrap() = "public".into();
                inner.bump(); // phones learn the public address at once
                wait_child(&slot, &inner); // hold it open; returns if cloudflared exits
                drop_tunnel(&slot);
            } else {
                drop_tunnel(&slot);
                if inner.public_url.lock().unwrap().is_empty() {
                    *inner.reach.lock().unwrap() = "lan".into();
                }
            }
            // Short pause before re-establishing so a flap doesn't spin the CPU.
            if inner.alive.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_secs(2));
            }
        }
    });
}

#[cfg(test)]
mod tunnel_tests {
    use super::{attach_public, page_of, public_url, safe_upload_name, sse_frame};

    #[test]
    fn tunnel_url_is_the_trycloudflare_address() {
        // The real cloudflared box line; the address sits between pipes and spaces.
        assert_eq!(
            public_url("INF |  https://owner-audience-reload-composed.trycloudflare.com    |").as_deref(),
            Some("https://owner-audience-reload-composed.trycloudflare.com"),
        );
        // The banner's own cloudflare.com / github links must never be mistaken for the tunnel.
        assert!(public_url("terms (https://www.cloudflare.com/website-terms/) and https://developers.cloudflare.com/x").is_none());
        assert!(public_url("see https://github.com/cloudflare/cloudflared/issues").is_none());
        assert_eq!(page_of("https://abc.trycloudflare.com", "ab"), "https://abc.trycloudflare.com/?t=ab");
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

    #[test]
    fn ws_accept_matches_rfc6455() {
        // The spec's worked example: key "dGhlIHNhbXBsZSBub25jZQ==" → this exact accept value.
        assert_eq!(super::ws_accept("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    }

    #[test]
    fn ws_framing_round_trip() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let p = l.local_addr().unwrap().port();
        let h = std::thread::spawn(move || l.accept().unwrap().0);
        let mut client = TcpStream::connect(("127.0.0.1", p)).unwrap();
        let mut server = h.join().unwrap();
        server.set_read_timeout(Some(Duration::from_secs(2))).ok();
        // Client → server frames are masked; ws_read must unmask them.
        let payload = b"hola";
        let mask = [9u8, 7, 5, 3];
        let mut frame = vec![0x81u8, 0x80 | payload.len() as u8];
        frame.extend_from_slice(&mask);
        for (i, c) in payload.iter().enumerate() { frame.push(c ^ mask[i & 3]); }
        client.write_all(&frame).unwrap();
        let (op, data) = super::ws_read(&mut server).unwrap();
        assert_eq!(op, 0x1);
        assert_eq!(data, b"hola");
        // Server → client frames are never masked.
        assert_eq!(super::ws_frame(0x1, b"ok"), vec![0x81u8, 0x02, b'o', b'k']);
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
            pty: crate::terminal::PtyManager::default(),
            pty_id: Mutex::new(None),
            term_tx: Mutex::new(None),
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
