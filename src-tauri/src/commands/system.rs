use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    os: &'static str,
    default_shell: String,
    home_dir: Option<String>,
}

/// Reports host platform details so the UI can adapt shortcuts and shell defaults.
#[tauri::command]
pub fn platform_info() -> PlatformInfo {
    let home_dir = std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).ok();
    PlatformInfo { os: std::env::consts::OS, default_shell: crate::terminal::default_shell(), home_dir }
}

/// Returns the absolute path of an agent CLI / editor, or None when it is not installed.
#[tauri::command]
pub async fn resolve_executable(name: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || resolve_executable_blocking(&name))
        .await
        .ok()
        .flatten()
}

/// Only plain executable names are accepted; this value is interpolated into a shell command.
fn is_safe_name(name: &str) -> bool {
    !name.is_empty() && name.len() < 64 && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

/// Resolves an executable through the user's login shell so PATH matches what a terminal sees
/// (GUI apps on macOS launch with a minimal PATH).
pub fn resolve_executable_blocking(name: &str) -> Option<String> {
    if !is_safe_name(name) {
        return None;
    }
    let output = if cfg!(windows) {
        crate::process::command("where.exe").arg(name).output().ok()?
    } else {
        crate::process::command(crate::terminal::default_shell())
            .args(["-l", "-c", &format!("command -v {name}")])
            .output()
            .ok()?
    };
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(String::from)
}

#[cfg(test)]
mod resolve_tests {
    use super::*;

    #[test]
    fn rejects_injection() {
        assert!(resolve_executable_blocking("ls; rm -rf /").is_none());
        assert!(resolve_executable_blocking("$(id)").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn finds_sh() {
        assert!(resolve_executable_blocking("sh").is_some());
        assert!(resolve_executable_blocking("definitely-not-a-real-binary-xyz").is_none());
    }
}
