//! Discord bot access. The bot token lives in the OS keyring (`secret_get("discord")`) and is
//! never sent to the frontend. Reads use allowlisted routes; attachments are proxied from the
//! Discord CDN (https + host allowlist, 10 MB cap) as data URLs.
use base64::Engine;
use std::sync::OnceLock;
use std::time::Duration;

use super::secrets::{secret_get, secret_set};

const API: &str = "https://discord.com/api/v10";
const MAX_ATTACHMENT: usize = 10 * 1024 * 1024;
const MAX_RETRY_SECS: f64 = 5.0;

fn is_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 25 && s.chars().all(|c| c.is_ascii_digit())
}

/// Allowlist: `/users/@me/guilds`, `/guilds/<id>/channels`, `/channels/<id>`,
/// `/channels/<id>/messages[?limit=1..=100][&before=<id>]`.
fn route(path: &str) -> bool {
    let (p, q) = path.split_once('?').unwrap_or((path, ""));
    let seg: Vec<&str> = p.split('/').collect();
    let query_ok = |q: &str| {
        q.is_empty()
            || q.split('&').enumerate().all(|(i, kv)| match kv.split_once('=') {
                Some(("limit", v)) => i == 0 && v.parse::<u32>().is_ok_and(|n| (1..=100).contains(&n)) && !v.starts_with('+'),
                Some(("before", v)) => is_id(v),
                _ => false,
            })
    };
    match seg.as_slice() {
        ["", "users", "@me", "guilds"] => q.is_empty(),
        ["", "guilds", id, "channels"] | ["", "channels", id] => is_id(id) && q.is_empty(),
        ["", "channels", id, "messages"] => is_id(id) && query_ok(q),
        _ => false,
    }
}

fn host_ok(url: &str) -> Option<reqwest::Url> {
    let u = reqwest::Url::parse(url).ok()?;
    let ok = u.scheme() == "https"
        && u.username().is_empty()
        && u.password().is_none()
        && u.port().is_none()
        && matches!(u.host_str(), Some("cdn.discordapp.com" | "media.discordapp.net"));
    ok.then_some(u)
}

fn within_cap(len: usize) -> bool {
    len <= MAX_ATTACHMENT
}

fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(60))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent("DiscordBot (https://github.com, 0.1)")
            .build()
            .expect("http client")
    })
}

async fn api_get(path: &str, token: &str) -> Result<reqwest::Response, String> {
    let url = format!("{API}{path}");
    for attempt in 0..2 {
        let res = client().get(&url).header("Authorization", format!("Bot {token}")).send().await.map_err(|e| e.to_string())?;
        match res.status().as_u16() {
            401 => return Err("Token de bot inválido".into()),
            403 => return Err("El bot no tiene permiso para leer este canal".into()),
            429 => {
                let wait = res.text().await.ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).and_then(|v| v["retry_after"].as_f64()).unwrap_or(1.0);
                if attempt == 1 || wait > MAX_RETRY_SECS {
                    return Err(format!("Discord limita peticiones, reintenta en {}s", wait.ceil() as u64));
                }
                tokio_sleep(wait).await;
            }
            _ => return Ok(res),
        }
    }
    Err("Discord limita peticiones, reintenta en unos segundos".into())
}

async fn tokio_sleep(secs: f64) {
    tauri::async_runtime::spawn_blocking(move || std::thread::sleep(Duration::from_secs_f64(secs))).await.ok();
}

/// Validate a bot token, store it in the keyring and return the bot's username.
#[tauri::command]
pub async fn discord_connect(token: String) -> Result<String, String> {
    let token = token.trim().to_string();
    let res = api_get("/users/@me", &token).await?;
    if !res.status().is_success() {
        return Err(format!("Discord respondió {}", res.status()));
    }
    let body = res.text().await.map_err(|e| e.to_string())?;
    let name = serde_json::from_str::<serde_json::Value>(&body).map_err(|e| e.to_string())?["username"].as_str().unwrap_or("bot").to_string();
    secret_set("discord".into(), token)?;
    Ok(name)
}

#[derive(serde::Serialize)]
pub struct BotInfo {
    pub name: String,
    /// Bot user id = application (client) id, used for the invite link.
    pub id: String,
    pub avatar_url: String,
}

/// Bot name/id from a `/users/@me` body.
pub fn bot_info(body: &str) -> Result<BotInfo, String> {
    let v: serde_json::Value = serde_json::from_str(body).map_err(|e| e.to_string())?;
    let id = v["id"].as_str().filter(|s| is_id(s)).ok_or("Respuesta de Discord sin id")?.to_string();
    let avatar_url = v["avatar"].as_str().map(|hash| format!("https://cdn.discordapp.com/avatars/{id}/{hash}.png?size=128")).unwrap_or_else(|| "https://cdn.discordapp.com/embed/avatars/0.png".into());
    Ok(BotInfo { name: v["username"].as_str().unwrap_or("bot").to_string(), id, avatar_url })
}

/// Validates the token already in the keyring (it never leaves Rust) and returns the bot.
#[tauri::command]
pub async fn discord_bot() -> Result<BotInfo, String> {
    let token = secret_get("discord").ok_or("No hay token de Discord guardado")?;
    let res = api_get("/users/@me", &token).await?;
    if !res.status().is_success() {
        return Err(format!("Discord respondió {}", res.status()));
    }
    bot_info(&res.text().await.map_err(|e| e.to_string())?)
}

/// One allowlisted GET against the Discord API; returns the response text.
#[tauri::command]
pub async fn discord_get(path: String) -> Result<String, String> {
    if !route(&path) {
        return Err(format!("GET {path} not allowed"));
    }
    let token = secret_get("discord").ok_or("Discord no está conectado")?;
    let res = api_get(&path, &token).await?;
    if !res.status().is_success() {
        return Err(format!("Discord respondió {}", res.status()));
    }
    res.text().await.map_err(|e| e.to_string())
}

#[derive(serde::Deserialize)]
pub struct Upload {
    name: String,
    base64: String,
}

fn upload_mime(name: &str, bytes: &[u8]) -> &'static str {
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return "image/gif";
    }
    match name.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "ogv" => "video/ogg",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "txt" => "text/plain",
        "json" => "application/json",
        _ => "application/octet-stream",
    }
}

fn upload_form(files: Vec<Upload>, body: String) -> Result<reqwest::multipart::Form, String> {
    use reqwest::multipart::{Form, Part};
    if files.len() > 10 {
        return Err("Máximo 10 archivos por mensaje".into());
    }
    let mut form = Form::new().text("payload_json", body);
    for (i, file) in files.into_iter().enumerate() {
        if file.name.trim().is_empty() || file.name.contains(['/', '\\']) || file.name.chars().any(char::is_control) {
            return Err("Nombre de archivo no válido".into());
        }
        if file.base64.len() > MAX_ATTACHMENT.div_ceil(3) * 4 {
            return Err("El adjunto supera 10 MB".into());
        }
        let bytes = base64::engine::general_purpose::STANDARD.decode(file.base64).map_err(|_| "Adjunto no válido")?;
        if !within_cap(bytes.len()) {
            return Err("El adjunto supera 10 MB".into());
        }
        let mime = upload_mime(&file.name, &bytes);
        let part = Part::bytes(bytes).file_name(file.name).mime_str(mime).map_err(|e| e.to_string())?;
        form = form.part(format!("files[{i}]"), part);
    }
    Ok(form)
}

/// Only the composer's explicit send action publishes attachments.
#[tauri::command]
pub async fn discord_send_message(channel_id: String, content: String, files: Option<Vec<Upload>>) -> Result<String, String> {
    if !is_id(&channel_id) {
        return Err("Canal de Discord no válido".into());
    }
    let content = content.trim();
    let files = files.unwrap_or_default();
    if (content.is_empty() && files.is_empty()) || content.encode_utf16().count() > 2000 {
        return Err("Escribe un mensaje de entre 1 y 2000 caracteres".into());
    }
    let token = secret_get("discord").ok_or("Discord no está conectado")?;
    let body = serde_json::json!({ "content": content, "allowed_mentions": { "parse": [] } });
    let request = client()
        .post(format!("{API}/channels/{channel_id}/messages"))
        .header("Authorization", format!("Bot {token}"));
    let request = if files.is_empty() {
        request.header("Content-Type", "application/json").body(body.to_string())
    } else {
        request.multipart(upload_form(files, body.to_string())?)
    };
    let res = request.send().await.map_err(|e| e.to_string())?;
    match res.status().as_u16() {
        200..=299 => res.text().await.map_err(|e| e.to_string()),
        401 => Err("Token de bot inválido".into()),
        403 => Err("El bot necesita el permiso Enviar mensajes en este canal".into()),
        429 => Err("Discord está limitando los envíos. Intenta de nuevo en unos segundos.".into()),
        _ => Err(format!("Discord respondió {}", res.status())),
    }
}

/// A CDN attachment as a data: URL. Capped at 10 MB.
#[tauri::command]
pub async fn discord_attachment(url: String) -> Result<String, String> {
    let u = host_ok(&url).ok_or("URL de adjunto no permitida")?;
    let res = client().get(u).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("Discord CDN respondió {}", res.status()));
    }
    let mime = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_string();
    if res.content_length().is_some_and(|n| !within_cap(n as usize)) {
        return Err("El adjunto supera 10 MB".into());
    }
    let mut res = res;
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        if !within_cap(buf.len() + chunk.len()) {
            return Err("El adjunto supera 10 MB".into());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&buf)))
}

#[cfg(test)]
mod tests {
    use super::*;

    // lemon-discord-AC-1
    #[test]
    fn bot_info_reads_name_and_validated_id() {
        let b = bot_info(r#"{"id":"1583441797135335528","username":"LemonBot"}"#).unwrap();
        assert_eq!((b.name.as_str(), b.id.as_str()), ("LemonBot", "1583441797135335528"));
        assert!(bot_info(r#"{"id":"../x","username":"a"}"#).is_err());
        assert!(bot_info("no json").is_err());
    }

    // lemon-motor-app-AC-9
    #[test]
    fn allowed_routes() {
        for p in ["/users/@me/guilds", "/guilds/1/channels", "/channels/1", "/channels/1/messages", "/channels/1/messages?limit=50", "/channels/1/messages?limit=50&before=2", "/channels/1/messages?before=2"] {
            assert!(route(p), "{p}");
        }
    }

    // lemon-motor-app-AC-9
    #[test]
    fn denied_routes() {
        for p in ["/channels/1/messages/2/reactions", "/guilds/x/channels", "/channels/1/messages?limit=0", "/channels/1/messages?limit=101", "/channels/1/messages?limit=5&x=1", "/channels/1/messages?before=a", "/users/@me", "/channels/1/messages?limit=5&limit=6", "/channels/1/../2", "/channels/1/messages/", "/guilds/1/channels?limit=5", "/webhooks/1", "channels/1"] {
            assert!(!route(p), "{p}");
        }
    }

    // lemon-motor-app-AC-9
    #[test]
    fn attachment_hosts() {
        assert!(host_ok("https://cdn.discordapp.com/attachments/1/2/a.png?ex=1").is_some());
        assert!(host_ok("https://media.discordapp.net/attachments/1/2/a.png").is_some());
        for u in ["https://evil.com/a.png", "http://cdn.discordapp.com/a.png", "https://cdn.discordapp.com.evil.com/a", "https://u@cdn.discordapp.com/a", "https://cdn.discordapp.com:8443/a", "not a url"] {
            assert!(host_ok(u).is_none(), "{u}");
        }
    }

    // lemon-motor-app-AC-9
    #[test]
    fn attachment_form_checks_names_and_data() {
        let file = |name: &str, data: &str| Upload { name: name.into(), base64: data.into() };
        assert!(upload_form(vec![file("Eva 1.png", "YWJj")], "{}".into()).is_ok());
        assert!(upload_form(vec![file("../test", "YWJj")], "{}".into()).is_err());
        assert!(upload_form(vec![file("test", "!")], "{}".into()).is_err());
        assert!(upload_form((0..11).map(|_| file("test", "YQ==")).collect(), "{}".into()).is_err());
    }

    #[test]
    fn upload_mime_keeps_video_and_detects_gif_bytes() {
        assert_eq!(upload_mime("clip.mp4", b"xxxx"), "video/mp4");
        assert_eq!(upload_mime("notes.pdf", b"%PDF"), "application/pdf");
        assert_eq!(upload_mime("x.bin", b"GIF89a...."), "image/gif");
        assert_eq!(upload_mime("data.bin", b"xxxx"), "application/octet-stream");
    }

    #[test]
    fn size_cap() {
        assert!(within_cap(MAX_ATTACHMENT));
        assert!(!within_cap(MAX_ATTACHMENT + 1));
    }
}
