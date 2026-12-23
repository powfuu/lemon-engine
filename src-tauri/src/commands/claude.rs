//! Optional Claude engine: drives the Claude Code CLI signed in with the user's Anthropic account.
//!
//! Scaffold: detection + account login + a single-shot text turn. Streaming and tool mapping (as
//! the Codex engine does) are intentionally left to tune later — this never touches the other engines.
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

fn candidates() -> Vec<PathBuf> {
    let mut v = Vec::new();
    #[cfg(not(windows))]
    if let Some(h) = home() {
        v.push(h.join(".local/bin/claude"));
        v.push(h.join(".npm-global/bin/claude"));
        v.push(h.join(".claude/local/claude"));
    }
    let path = std::env::var_os("PATH").unwrap_or_default();
    for dir in std::env::split_paths(&path) {
        for name in if cfg!(windows) { &["claude.exe", "claude.cmd"][..] } else { &["claude"][..] } {
            v.push(dir.join(name));
        }
    }
    v
}

pub fn find_claude() -> Option<PathBuf> {
    candidates().into_iter().find(|p| p.is_file())
}

fn run_out(bin: &Path, args: &[&str]) -> Option<String> {
    let o = crate::process::command(bin).args(args).stdin(Stdio::null()).output().ok()?;
    Some(format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeStatus {
    pub path: Option<String>,
    pub version: Option<String>,
    pub logged_in: bool,
    pub email: Option<String>,
    pub plan: Option<String>,
}

/// Binary presence, version and `claude auth status` (JSON) for the account.
#[tauri::command]
pub async fn claude_status() -> Result<ClaudeStatus, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(bin) = find_claude() else { return ClaudeStatus::default() };
        let version = run_out(&bin, &["--version"]).map(|s| s.trim().split_whitespace().next().unwrap_or("").to_string());
        let mut st = ClaudeStatus { path: Some(bin.to_string_lossy().into()), version, ..Default::default() };
        if let Some(out) = run_out(&bin, &["auth", "status"]) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(out.trim()) {
                st.logged_in = v.get("loggedIn").and_then(|x| x.as_bool()).unwrap_or(false);
                st.email = v.get("email").and_then(|x| x.as_str()).map(String::from);
                st.plan = v.get("subscriptionType").and_then(|x| x.as_str()).map(String::from);
            }
        }
        st
    })
    .await
    .map_err(|e| e.to_string())
}

/// Opens the account sign-in (`claude auth login`) and waits for it to finish.
#[tauri::command]
pub async fn claude_login() -> Result<(), String> {
    let bin = find_claude().ok_or("Claude Code no está instalado")?;
    tauri::async_runtime::spawn_blocking(move || {
        let o = crate::process::command(&bin).args(["auth", "login"]).stdin(Stdio::null()).output().map_err(|e| e.to_string())?;
        if o.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&o.stderr).trim().to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// One non-interactive prompt → the assistant's text reply. `cwd` scopes Claude to the project.
#[tauri::command]
pub async fn claude_run(prompt: String, model: Option<String>, cwd: Option<String>) -> Result<String, String> {
    let bin = find_claude().ok_or("Claude Code no está instalado")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = crate::process::command(&bin);
        cmd.args(["-p", &prompt, "--output-format", "text"]);
        if let Some(m) = model.filter(|m| !m.is_empty()) {
            cmd.args(["--model", &m]);
        }
        if let Some(d) = cwd.filter(|d| !d.is_empty()) {
            cmd.current_dir(d);
        }
        let o = cmd.stdin(Stdio::null()).output().map_err(|e| format!("No se pudo iniciar Claude: {e}"))?;
        if o.status.success() {
            Ok(String::from_utf8_lossy(&o.stdout).trim().to_string())
        } else {
            Err(String::from_utf8_lossy(&o.stderr).trim().to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
