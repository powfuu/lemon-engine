//! Download the latest GitHub release and install it. macOS uses the .dmg, Windows the NSIS setup.exe.
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::io::Write;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

/// Progress sent to the frontend's downloads panel (same shape as installer::Download).
#[derive(Serialize, Clone)]
pub struct Progress {
    id: String,
    label: String,
    phase: String, // download | extract | done | error
    received: u64,
    total: Option<u64>,
    message: Option<String>,
}

fn step(ch: &Channel<Progress>, label: &str, phase: &str, received: u64, total: Option<u64>) {
    let _ = ch.send(Progress { id: "update".into(), label: label.into(), phase: phase.into(), received, total, message: None });
}

const API: &str = "https://api.github.com/repos/powfuu/lemon-engine/releases/latest";

#[derive(Deserialize)]
struct Release {
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

fn client() -> reqwest::Client {
    reqwest::Client::builder().user_agent("LemonMotor").build().expect("http client")
}

fn pick(assets: &[Asset]) -> Result<&Asset, String> {
    let name = |a: &Asset| a.name.to_lowercase();
    let found = if cfg!(target_os = "macos") {
        assets.iter().find(|a| name(a).ends_with(".dmg"))
    } else if cfg!(windows) {
        assets.iter().find(|a| name(a).ends_with("-setup.exe")).or_else(|| assets.iter().find(|a| name(a).ends_with(".msi")))
    } else {
        None
    };
    found.ok_or_else(|| "Esta versión no trae instalador para este sistema.".into())
}

async fn latest() -> Result<Release, String> {
    let text = client().get(API).header("Accept", "application/vnd.github+json").send().await
        .and_then(|r| r.error_for_status()).map_err(|e| format!("No se pudo mirar GitHub: {e}"))?
        .text().await.map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

async fn download(url: &str, to: &std::path::Path, label: &str, ch: &Channel<Progress>) -> Result<(), String> {
    let res = client().get(url).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("Descarga fallida: {e}"))?;
    let total = res.content_length();
    if let Some(parent) = to.parent() { std::fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    let mut file = std::fs::File::create(to).map_err(|e| e.to_string())?;
    step(ch, label, "download", 0, total);
    let mut received = 0u64;
    let mut last = 0u64;
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        received += chunk.len() as u64;
        if received - last >= 262_144 {
            last = received;
            step(ch, label, "download", received, total);
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    step(ch, label, "download", received, total);
    Ok(())
}

/// Downloads the latest installer (streaming progress to the panel) and swaps this app for it. Quits.
#[tauri::command]
pub async fn app_install_update(app: AppHandle, label: String, on_progress: Channel<Progress>) -> Result<(), String> {
    let release = latest().await?;
    let asset = pick(&release.assets)?;
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("updates");
    let file = dir.join(&asset.name);
    download(&asset.browser_download_url, &file, &label, &on_progress).await?;
    step(&on_progress, &label, "extract", 1, Some(1)); // "Instalando" while the installer runs
    let path = file.to_string_lossy().replace('\'', "");
    #[cfg(target_os = "macos")]
    {
        let pid = std::process::id();
        let script = format!(
            r#"while kill -0 {pid} 2>/dev/null; do sleep 0.4; done
MOUNT=$(hdiutil attach -nobrowse -readonly '{path}' | sed -n 's#.*\(/Volumes/.*\)#\1#p' | head -1)
APP=$(find "$MOUNT" -maxdepth 3 -name '*.app' -print -quit)
[ -n "$APP" ] || exit 1
DEST="/Applications/$(basename "$APP")"
rm -rf "$DEST"
ditto "$APP" "$DEST"
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true
hdiutil detach "$MOUNT" -quiet || true
open "$DEST"
"#
        );
        let sh = dir.join("install.sh");
        std::fs::write(&sh, script).map_err(|e| e.to_string())?;
        // `nohup` + `&` detaches the installer so it survives this app quitting. (`setsid` does not
        // exist on macOS, which silently broke the whole update — the app quit without installing.)
        std::process::Command::new("sh")
            .arg("-c")
            .arg(format!("nohup sh '{}' </dev/null >/tmp/lemon-update.log 2>&1 &", sh.display()))
            .spawn()
            .map_err(|e| format!("No se pudo instalar: {e}"))?;
    }
    #[cfg(windows)]
    {
        let silent = if path.to_lowercase().ends_with(".msi") {
            format!("msiexec /i \"{path}\" /qn")
        } else {
            format!("\"{path}\" /S")
        };
        std::process::Command::new("cmd")
            .args(["/C", "start", "", "/MIN", "cmd", "/C", &format!("timeout /t 2 /nobreak >nul & {silent}")])
            .spawn()
            .map_err(|e| format!("No se pudo instalar: {e}"))?;
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = path;
        return Err("Actualización automática solo en macOS y Windows.".into());
    }
    step(&on_progress, &label, "done", 1, Some(1));
    app.exit(0);
    Ok(())
}
