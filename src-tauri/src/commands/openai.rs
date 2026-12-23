//! OpenAI client. The API key is read from the keychain here and never leaves Rust.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};
use tauri::{ipc::Channel, State};

const BASE: &str = "https://api.openai.com/v1";

#[derive(Default)]
pub struct Cancels(Mutex<HashSet<String>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    thread_id: String,
    model: String,
    effort: Option<String>,
    fast: Option<bool>,
    instructions: String,
    input: Value,
    previous_response_id: Option<String>,
    tools: Vec<Value>,
    format: Option<Value>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum ChatEvent {
    Delta(String),
    ToolCall { call_id: String, name: String, arguments: String },
    Done { response_id: String },
    Error(String),
}

fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().connect_timeout(std::time::Duration::from_secs(15)).build().expect("http client"))
}

fn key() -> Result<String, String> {
    super::secrets::secret_get("openai").ok_or_else(|| "Falta la API key de OpenAI (Ajustes → Cuentas)".to_string())
}

fn err_message(body: &str) -> Option<String> {
    let v: Value = serde_json::from_str(body).ok()?;
    v["error"]["message"].as_str().map(str::to_string)
}

pub(crate) fn map_error(status: u16, body: &str, model: &str, key: &str) -> String {
    let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    let code = v["error"]["code"].as_str().unwrap_or("");
    let msg = err_message(body).unwrap_or_default();
    if status == 401 {
        return "API key inválida".into();
    }
    if status == 404 || code == "model_not_found" {
        return format!("El modelo «{model}» no existe en tu cuenta");
    }
    if status == 429 {
        return "Límite de OpenAI alcanzado".into();
    }
    if status == 400 && msg.contains("previous_response") {
        return "previous_response_not_found".into();
    }
    let msg = if msg.is_empty() { format!("Error de OpenAI (HTTP {status})") } else { msg };
    if key.is_empty() { msg } else { msg.replace(key, "[redactada]") }
}

pub(crate) fn parse_event(v: &Value) -> Option<ChatEvent> {
    let s = |x: &Value| x.as_str().unwrap_or_default().to_string();
    match v["type"].as_str()? {
        "response.output_text.delta" => Some(ChatEvent::Delta(s(&v["delta"]))),
        "response.output_item.done" if v["item"]["type"] == "function_call" => Some(ChatEvent::ToolCall {
            call_id: s(&v["item"]["call_id"]),
            name: s(&v["item"]["name"]),
            arguments: s(&v["item"]["arguments"]),
        }),
        "response.completed" => Some(ChatEvent::Done { response_id: s(&v["response"]["id"]) }),
        "error" => Some(ChatEvent::Error(v["message"].as_str().or(v["error"]["message"].as_str()).unwrap_or("Error de OpenAI").to_string())),
        "response.failed" => Some(ChatEvent::Error(v["response"]["error"]["message"].as_str().unwrap_or("La respuesta falló").to_string())),
        _ => None,
    }
}

/// Drains complete SSE events from `buf`, returning their `data:` payloads (without `[DONE]`).
pub(crate) fn take_events(buf: &mut String) -> Vec<String> {
    if buf.contains('\r') {
        *buf = buf.replace("\r\n", "\n");
    }
    let mut out = Vec::new();
    while let Some(i) = buf.find("\n\n") {
        let block: String = buf.drain(..i + 2).collect();
        let data: Vec<&str> = block.lines().filter_map(|l| l.strip_prefix("data:")).map(str::trim_start).collect();
        let data = data.join("\n");
        if !data.is_empty() && data != "[DONE]" {
            out.push(data);
        }
    }
    out
}

fn is_cancelled(c: &Cancels, thread: &str) -> bool {
    c.0.lock().unwrap().contains(thread)
}

fn build_body(req: &ChatRequest) -> Value {
    let mut b = json!({"model": req.model, "instructions": req.instructions, "input": req.input, "stream": true, "store": true});
    if let Some(fast) = req.fast { b["service_tier"] = json!(if fast { "priority" } else { "default" }); }
    if let Some(level) = &req.effort { b["reasoning"] = json!({"effort": level}); }
    if let Some(p) = &req.previous_response_id {
        b["previous_response_id"] = json!(p);
    }
    if !req.tools.is_empty() {
        b["tools"] = json!(req.tools);
    }
    if let Some(f) = &req.format {
        b["text"] = json!({"format": f});
    }
    b
}

fn valid_size(s: &str) -> bool {
    matches!(s, "1024x1024" | "1024x1536" | "1536x1024")
}

async fn post(path: &str, key: &str, body: &Value) -> Result<reqwest::Response, String> {
    client()
        .post(format!("{BASE}{path}"))
        .bearer_auth(key)
        .header("content-type", "application/json")
        .body(serde_json::to_vec(body).map_err(|e| e.to_string())?)
        .send()
        .await
        .map_err(|e| format!("No se pudo conectar con OpenAI: {}", e.without_url()))
}

#[tauri::command]
pub async fn openai_models() -> Result<Vec<String>, String> {
    let key = key()?;
    let r = client().get(format!("{BASE}/models")).bearer_auth(&key).send().await.map_err(|e| format!("No se pudo conectar con OpenAI: {}", e.without_url()))?;
    let status = r.status().as_u16();
    let body = r.text().await.map_err(|e| e.to_string())?;
    if status >= 400 {
        return Err(map_error(status, &body, "", &key));
    }
    let v: Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    let mut ids: Vec<String> = v["data"].as_array().map(|a| a.iter().filter_map(|m| m["id"].as_str().map(str::to_string)).collect()).unwrap_or_default();
    ids.sort();
    Ok(ids)
}

#[tauri::command]
pub async fn openai_chat(state: State<'_, Cancels>, req: ChatRequest, on_event: Channel<ChatEvent>) -> Result<(), String> {
    use futures_util::StreamExt;
    state.0.lock().unwrap().remove(&req.thread_id);
    let key = key()?;
    let resp = post("/responses", &key, &build_body(&req)).await?;
    let status = resp.status().as_u16();
    if status >= 400 {
        let body = resp.text().await.unwrap_or_default();
        let _ = on_event.send(ChatEvent::Error(map_error(status, &body, &req.model, &key)));
        return Ok(());
    }
    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    let mut raw: Vec<u8> = Vec::new();
    loop {
        // Poll the cancel flag so Stop works even while the stream is stalled.
        let next = loop {
            if is_cancelled(&state, &req.thread_id) {
                let _ = on_event.send(ChatEvent::Error("cancelado".into()));
                return Ok(());
            }
            tokio::select! {
                n = stream.next() => break n,
                _ = tokio::time::sleep(std::time::Duration::from_millis(250)) => {}
            }
        };
        let Some(chunk) = next else { break };
        if is_cancelled(&state, &req.thread_id) {
            let _ = on_event.send(ChatEvent::Error("cancelado".into()));
            return Ok(());
        }
        let chunk = match chunk {
            Ok(c) => c,
            Err(e) => {
                let _ = on_event.send(ChatEvent::Error(format!("Conexión interrumpida: {}", e.without_url())));
                return Ok(());
            }
        };
        raw.extend_from_slice(&chunk);
        // Keep an incomplete UTF-8 tail for the next chunk.
        let valid = match std::str::from_utf8(&raw) {
            Ok(s) => s.len(),
            Err(e) => e.valid_up_to(),
        };
        buf.push_str(std::str::from_utf8(&raw[..valid]).unwrap_or_default());
        raw.drain(..valid);
        for data in take_events(&mut buf) {
            if let Some(ev) = serde_json::from_str::<Value>(&data).ok().as_ref().and_then(parse_event) {
                let last = matches!(ev, ChatEvent::Done { .. } | ChatEvent::Error(_));
                let _ = on_event.send(ev);
                if last {
                    return Ok(());
                }
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn openai_cancel(state: State<'_, Cancels>, thread_id: String) {
    state.0.lock().unwrap().insert(thread_id);
}

/// `data:image/...;base64,...` from the project's art-style set.
pub(crate) fn decode_style_ref(url: &str) -> Result<(String, String, Vec<u8>), String> {
    use base64::Engine;
    let (head, b64) = url.split_once(',').ok_or("referencia de estilo no válida")?;
    let (mime, ext) = if head.contains("jpeg") || head.contains("jpg") {
        ("image/jpeg", "jpg")
    } else if head.contains("webp") {
        ("image/webp", "webp")
    } else if head.contains("gif") {
        ("image/gif", "gif")
    } else {
        ("image/png", "png")
    };
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim()).map_err(|e| e.to_string())?;
    if bytes.is_empty() {
        return Err("referencia de estilo vacía".into());
    }
    Ok((mime.into(), ext.into(), bytes))
}

async fn generations(key: &str, model: &str, prompt: &str, size: &str) -> Result<reqwest::Response, String> {
    post("/images/generations", key, &json!({"model": model, "prompt": prompt, "size": size, "n": 1})).await
}

/// Image edit with the style references attached, so the generator sees them and not only the text.
async fn edit_with_style(key: &str, model: &str, prompt: &str, size: &str, refs: &[String]) -> Result<reqwest::Response, String> {
    let mut form = reqwest::multipart::Form::new()
        .text("model", model.to_string())
        .text("prompt", prompt.to_string())
        .text("size", size.to_string())
        .text("n", "1");
    for (i, url) in refs.iter().take(10).enumerate() {
        let (mime, ext, bytes) = decode_style_ref(url)?;
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name(format!("style-{i}.{ext}"))
            .mime_str(&mime)
            .map_err(|e| e.to_string())?;
        form = form.part("image[]", part);
    }
    client()
        .post(format!("{BASE}/images/edits"))
        .bearer_auth(key)
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("No se pudo conectar con OpenAI: {}", e.without_url()))
}

#[tauri::command]
pub async fn openai_image(model: String, prompt: String, size: String, references: Option<Vec<String>>) -> Result<String, String> {
    use base64::Engine;
    if !valid_size(&size) {
        return Err("Tamaño de imagen no válido".into());
    }
    let key = key()?;
    let refs = references.unwrap_or_default();
    let resp = if refs.is_empty() {
        generations(&key, &model, &prompt, &size).await?
    } else {
        match edit_with_style(&key, &model, &prompt, &size, &refs).await {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                let status = r.status().as_u16();
                let body = r.text().await.unwrap_or_default();
                // The chat model already saw the style. A model that cannot take reference images still generates.
                if status == 400 || status == 404 || status == 415 {
                    generations(&key, &model, &prompt, &size).await?
                } else {
                    return Err(map_error(status, &body, &model, &key));
                }
            }
            Err(e) => return Err(e),
        }
    };
    let status = resp.status().as_u16();
    let body = resp.text().await.map_err(|e| e.to_string())?;
    if status >= 400 {
        return Err(map_error(status, &body, &model, &key));
    }
    let v: Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    let item = &v["data"][0];
    if let Some(b) = item["b64_json"].as_str() {
        return Ok(b.to_string());
    }
    match item["url"].as_str() {
        Some(u) if u.starts_with("https://") => {
            let r = client().get(u).send().await.map_err(|e| e.without_url().to_string())?;
            let bytes = r.bytes().await.map_err(|e| e.to_string())?;
            Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
        }
        _ => Err("OpenAI no devolvió ninguna imagen".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn style_ref_reads_a_png_data_url() {
        let (mime, ext, bytes) = decode_style_ref("data:image/png;base64,aGVsbG8=").unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(ext, "png");
        assert_eq!(bytes, b"hello");
        assert!(decode_style_ref("nope").is_err());
        let (mime, ext, _) = decode_style_ref("data:image/jpeg;base64,YQ==").unwrap();
        assert_eq!((mime.as_str(), ext.as_str()), ("image/jpeg", "jpg"));
    }

    // lemon-motor-app-AC-openai
    #[test]
    fn parses_text_delta() {
        let v = json!({"type":"response.output_text.delta","delta":"Hola"});
        assert_eq!(parse_event(&v), Some(ChatEvent::Delta("Hola".into())));
    }

    // lemon-motor-app-AC-openai
    #[test]
    fn parses_function_call_done_only() {
        let v = json!({"type":"response.output_item.done","item":{"type":"function_call","call_id":"c1","name":"read_file","arguments":"{\"path\":\"a\"}"}});
        assert_eq!(
            parse_event(&v),
            Some(ChatEvent::ToolCall { call_id: "c1".into(), name: "read_file".into(), arguments: "{\"path\":\"a\"}".into() })
        );
        let msg = json!({"type":"response.output_item.done","item":{"type":"message"}});
        assert_eq!(parse_event(&msg), None);
        assert_eq!(parse_event(&json!({"type":"response.output_item.added","item":{"type":"function_call"}})), None);
    }

    // lemon-motor-app-AC-openai
    #[test]
    fn parses_completed_and_errors() {
        let v = json!({"type":"response.completed","response":{"id":"resp_1"}});
        assert_eq!(parse_event(&v), Some(ChatEvent::Done { response_id: "resp_1".into() }));
        assert_eq!(parse_event(&json!({"type":"error","message":"boom"})), Some(ChatEvent::Error("boom".into())));
        let f = json!({"type":"response.failed","response":{"error":{"message":"bad"}}});
        assert_eq!(parse_event(&f), Some(ChatEvent::Error("bad".into())));
        assert_eq!(parse_event(&json!({"type":"response.created"})), None);
    }

    // lemon-motor-app-AC-openai
    #[test]
    fn maps_http_errors() {
        assert_eq!(map_error(401, "{}", "m", "k"), "API key inválida");
        assert_eq!(map_error(404, "{}", "gpt-x", "k"), "El modelo «gpt-x» no existe en tu cuenta");
        assert_eq!(map_error(400, r#"{"error":{"code":"model_not_found","message":"x"}}"#, "gpt-x", "k"), "El modelo «gpt-x» no existe en tu cuenta");
        assert_eq!(map_error(429, "{}", "m", "k"), "Límite de OpenAI alcanzado");
        assert_eq!(map_error(400, r#"{"error":{"message":"Previous response with id 'r' not found. previous_response_id"}}"#, "m", "k"), "previous_response_not_found");
        assert_eq!(map_error(500, r#"{"error":{"message":"oops"}}"#, "m", "k"), "oops");
        // the key must never be echoed back
        assert!(!map_error(500, r#"{"error":{"message":"bad key sk-SECRET123"}}"#, "m", "sk-SECRET123").contains("SECRET"));
    }

    // lemon-motor-app-AC-openai
    #[test]
    fn sse_buffer_splits_events_across_chunks() {
        let mut buf = String::new();
        buf.push_str("event: a\ndata: {\"x\":1}\n\nda");
        assert_eq!(take_events(&mut buf), vec!["{\"x\":1}".to_string()]);
        buf.push_str("ta: {\"y\":2}\r\n\r\ndata: [DONE]\n\n");
        assert_eq!(take_events(&mut buf), vec!["{\"y\":2}".to_string()]);
        assert_eq!(buf, "");
    }

    // lemon-motor-app-AC-openai
    #[test]
    fn cancel_flag_is_per_thread_and_cleared_on_start() {
        let c = Cancels::default();
        c.0.lock().unwrap().insert("t1".into());
        assert!(is_cancelled(&c, "t1"));
        assert!(!is_cancelled(&c, "t2"));
        c.0.lock().unwrap().remove("t1");
        assert!(!is_cancelled(&c, "t1"));
    }

    // lemon-motor-app-AC-openai
    #[test]
    fn body_omits_empty_tools_and_sets_format() {
        let mut req = ChatRequest {
            effort: None,
            fast: None,
            thread_id: "t".into(),
            model: "m".into(),
            instructions: "i".into(),
            input: json!("hola"),
            previous_response_id: None,
            tools: vec![],
            format: Some(json!({"type":"json_schema"})),
        };
        let b = build_body(&req);
        assert!(b.get("tools").is_none() && b.get("previous_response_id").is_none());
        assert_eq!(b["text"]["format"]["type"], "json_schema");
        assert_eq!(b["stream"], true);
        assert!(b.get("reasoning").is_none());
        assert!(b.get("service_tier").is_none());
        req.fast = Some(true);
        assert_eq!(build_body(&req)["service_tier"], "priority");
        req.effort = Some("high".into());
        assert_eq!(build_body(&req)["reasoning"]["effort"], "high");
    }

    // lemon-motor-app-AC-openai
    #[test]
    fn image_size_allowlist() {
        assert!(valid_size("1024x1024") && valid_size("1024x1536") && valid_size("1536x1024"));
        assert!(!valid_size("9999x9999"));
    }
}
