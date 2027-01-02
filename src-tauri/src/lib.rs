mod blender;
mod commands;
mod eod;
mod fonts;
mod git;
mod godot;
pub mod godot_proxy;
pub mod agent_tools;
mod persistence;
mod process;
mod protocol;
pub mod sprites2d;
mod terminal;

use tauri::Manager;
use terminal::PtyManager;

/// When the frontend last reported (ms; 0 = not yet). It reports from a setInterval, which keeps
/// running even when the window loses focus — so losing focus to the game does NOT disarm the guard.
static LAST_REPORT_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// How long (ms) since the view actually painted, as last reported (rAF stall). Grows when the
/// compositor is starved even though the JS timer still runs.
static PAINT_STALL_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// Last reported document.hidden — a hidden/minimized studio legitimately stops painting.
static UI_HIDDEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Heartbeat from the frontend's setInterval. `stalled` = ms since the last real paint (rAF), `hidden`
/// = document.hidden. Used by the watchdog to tell a true freeze from a backgrounded window.
#[tauri::command]
fn studio_heartbeat(stalled: u64, hidden: bool) {
    use std::sync::atomic::Ordering::SeqCst;
    LAST_REPORT_MS.store(now_ms(), SeqCst);
    PAINT_STALL_MS.store(stalled, SeqCst);
    UI_HIDDEN.store(hidden, SeqCst);
}

/// The studio must never stay frozen because of the game. A background thread (independent of the UI
/// event loop) watches the heartbeat: if the view is not painting (rAF stalled, or the JS timer itself
/// stopped) while visible and a Godot is alive, it kills Godot so the compositor — and the whole
/// studio — recover, then tells the UI to show a retry error.
///
/// Everything here is LOCK-FREE on purpose: the freeze can be the main thread holding the GodotNative
/// mutex (or stuck in the windowing layer), so the watchdog must never take an app lock or it would
/// block on the very thing it is trying to rescue. It reads atomics and kills the process directly.
fn start_freeze_watchdog(app: tauri::AppHandle) {
    use std::sync::atomic::Ordering::SeqCst;
    use tauri::Emitter;
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(1000));
        let report = LAST_REPORT_MS.load(SeqCst);
        if report == 0 || UI_HIDDEN.load(SeqCst) {
            continue; // not started / just recovered / window hidden (painting legitimately stopped)
        }
        // Frozen if the JS timer itself stopped reporting (whole webview stuck) OR the last report said
        // the view had not painted for a while (compositor starved while the timer still ran).
        let frozen = now_ms().saturating_sub(report) > 2500 || PAINT_STALL_MS.load(SeqCst) > 2000;
        if !frozen {
            continue;
        }
        let alive = std::process::Command::new("/usr/bin/pgrep").args(["-x", "Godot"]).output()
            .map(|o| !o.stdout.is_empty()).unwrap_or(false);
        if !alive {
            continue;
        }
        // Kill the game directly (no app locks) so the compositor and the studio recover.
        let _ = std::process::Command::new("/usr/bin/pkill").args(["-x", "Godot"]).status();
        let _ = app.emit("game-froze-recovered", ());
        LAST_REPORT_MS.store(0, SeqCst); // re-arm only once fresh reports resume
        PAINT_STALL_MS.store(0, SeqCst);
    });
}

#[tauri::command]
fn startup_status(app: tauri::AppHandle, message: String) {
    if let Some(splash) = app.get_webview_window("splash") {
        let text = serde_json::Value::String(message);
        // Only the label: replacing the whole line also deleted the percentage beside it.
        let _ = splash.eval(format!("(document.querySelector('#startup-status .label') || document.getElementById('startup-status')).textContent = {text}"));
    }
}

#[tauri::command]
fn startup_ready(app: tauri::AppHandle) -> tauri::Result<()> {
    if let Some(splash) = app.get_webview_window("splash") {
        if let Some(main) = app.get_webview_window("main") {
            main.show()?;
            splash.destroy()?;
            main.set_focus()?;
        }
    }
    Ok(())
}

/// Where crash traces are appended so a freeze/panic is never lost (read it after a crash).
fn crash_log_path() -> Option<std::path::PathBuf> {
    let base = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join("Library/Logs"))
    } else {
        std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".local/state"))
    }?;
    Some(base.join("LemonStudio").join("crash.log"))
}

/// Log every Rust panic (thread, location, message, backtrace) to disk and stderr instead of dying
/// silently, so recurring crashes can be diagnosed. Does not change behaviour otherwise.
fn install_panic_logger() {
    if std::env::var_os("RUST_BACKTRACE").is_none() {
        std::env::set_var("RUST_BACKTRACE", "1");
    }
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let bt = std::backtrace::Backtrace::force_capture();
        let loc = info.location().map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column())).unwrap_or_default();
        let msg = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "panic".into());
        let thread = std::thread::current().name().unwrap_or("unknown").to_string();
        let entry = format!("\n==== PANIC ====\nthread: {thread}\nat: {loc}\nmsg: {msg}\n{bt}\n");
        if let Some(path) = crash_log_path() {
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
                use std::io::Write;
                let _ = f.write_all(entry.as_bytes());
            }
        }
        eprintln!("{entry}");
        default(info);
    }));
}

pub fn run() {
    install_panic_logger();
    tauri::Builder::default()
        .on_page_load(|view, payload| {
            if view.label() != "splash" || payload.event() != tauri::webview::PageLoadEvent::Finished {
                return;
            }
            let version = &view.app_handle().package_info().version;
            let build = if cfg!(debug_assertions) { " · Desarrollo" } else { "" };
            let os = if cfg!(windows) { "Windows" } else { "macOS" };
            let arch = match std::env::consts::ARCH {
                "x86_64" => "x64",
                "aarch64" => "ARM64",
                other => other,
            };
            let _ = view.eval(format!(
                "document.getElementById('version').textContent = 'Versión {version}{build}';
                 document.getElementById('platform').textContent = '{os} · {arch}';"
            ));
        })
        .setup(|app| {
            // No Godot window (agents, editors, debug runs) may take the screen from the user.
            #[cfg(windows)]
            godot::guard_windows::start();
            let handle = app.handle().clone();
            // Keep the main window accessible even if frontend initialization fails.
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(12)).await;
                let _ = startup_ready(handle);
            });
            start_freeze_watchdog(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "splash" && matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                window.app_handle().exit(0);
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .manage(PtyManager::default())
        .manage(commands::openai::Cancels::default())
        .manage(commands::exec::Runs::default())
        .manage(commands::blender::ModelRuns::default())
        .manage(commands::codex::CodexRuns::default())
        .manage(commands::claude::ClaudeRuns::default())
        .manage(commands::recording::Recording::default())
        .manage(protocol::WebRoots::default())
        .manage(godot::watch::Watcher::default())
        .manage(godot::native::GodotNative::default())
        .manage(commands::remote::Remote::default())
        .register_asynchronous_uri_scheme_protocol("lemon", protocol::handle)
        .invoke_handler(tauri::generate_handler![
            startup_status,
            startup_ready,
            studio_heartbeat,
            commands::system::platform_info,
            commands::terminal::pty_spawn,
            commands::terminal::pty_write,
            commands::terminal::pty_resize,
            commands::terminal::pty_kill,
            commands::terminal::list_shells,
            commands::system::resolve_executable,
            commands::state::state_load,
            commands::state::state_save,
            commands::state::state_remove,
            commands::git::git_status,
            commands::git::git_log,
            commands::git::git_diff,
            commands::git::git_stage,
            commands::git::git_unstage,
            commands::git::git_discard,
            commands::git::git_commit,
            commands::git::git_push,
            commands::git::git_pull,
            commands::git::git_pull_rebase,
            commands::git::git_branches,
            commands::git::git_switch,
            commands::git::git_create_branch,
            commands::git::git_worktrees,
            commands::git::git_add_worktree,
            commands::git::git_remove_worktree,
            commands::git::list_files,
            commands::git::git_log_page,
            commands::git::git_commit_detail,
            commands::git::git_commit_diff,
            commands::git::git_remote_branches,
            commands::git::git_branch_create,
            commands::git::git_checkout_remote,
            commands::git::git_branch_delete,
            commands::git::git_remote_branch_delete,
            commands::git::git_branch_rename,
            commands::git::git_merge,
            commands::git::git_merge_abort,
            commands::git::git_fetch,
            commands::git::git_cherry_pick,
            commands::git::git_revert,
            commands::git::git_tag_create,
            commands::git::git_stash_list,
            commands::git::git_stash_push,
            commands::git::git_stash_op,
            commands::git::git_flow_config,
            commands::git::git_flow_start,
            commands::git::git_flow_finish,
            commands::git::git_remotes,
            commands::git::git_remote_set_url,
            commands::git::git_remote_add,
            commands::git::git_remote_remove,
            commands::git::git_store_credential,
            commands::git::git_gcm_installed,
            commands::git::git_browser_login,
            commands::git::git_remote_signed_in,
            commands::git::git_pull_branch,
            commands::git::git_push_branch,
            commands::git::git_merge_state,
            commands::git::git_merge_continue,
            commands::git::git_stage_resolved,
            commands::fonts::nerd_fonts,
            commands::fonts::read_font,
            commands::library::library_scan,
            commands::library::project_create,
            commands::secrets::secret_set,
            commands::secrets::secret_delete,
            commands::secrets::secret_present,
            commands::git::git_init,
            commands::git::git_clone,
            commands::git::git_checkpoint,
            commands::git::git_checkpoint_changes,
            commands::git::git_checkpoint_restore,
            commands::openai::openai_models,
            commands::openai::openai_chat,
            commands::openai::openai_cancel,
            commands::openai::openai_image,
            commands::fs::fs_list,
            commands::fs::fs_tree,
            commands::fs::fs_read,
            commands::fs::fs_write,
            commands::fs::fs_edit,
            commands::fs::fs_delete,
            commands::fs::fs_save_copy,
            commands::fs::fs_trash_file,
            commands::fs::fs_search,
            commands::fs::fs_read_base64,
            commands::fs::fs_write_base64,
            commands::fs::project_is_godot,
            commands::exec::agent_exec,
            commands::exec::agent_kill,
            commands::godot::godot_detect,
            commands::godot::godot_input,
            commands::godot::godot_command,
            commands::godot::godot_screenshot_clipboard,
            commands::godot::godot_frame,
            commands::godot::godot_save_state,
            commands::recording::godot_web_frame,
            commands::previews::preview_prepare,
            commands::previews::preview_collect,
            commands::previews::preview_read,
            commands::previews::preview_import,
            commands::previews::preview_reveal,
            commands::previews::project_reveal,
            commands::media::media_download,
            commands::media::media_read,
            commands::media::web_page_fetch,
            commands::media::keep_awake,
            commands::recording::godot_web_screenshot,
            commands::recording::godot_record_start,
            commands::recording::godot_record_stop,
            commands::recording::godot_web_clip,
            commands::assets::assets_index,
            commands::assets::project_files,
            commands::assets::test_scripts,
            commands::discord::discord_bot,
            commands::codex::codex_status,
            commands::codex::codex_login,
            commands::codex::codex_run,
            commands::codex::codex_kill,
            commands::codex::codex_limits,
            commands::claude::claude_status,
            commands::claude::claude_models,
            commands::claude::claude_login,
            commands::claude::claude_run,
            commands::claude::claude_kill,
            commands::blender::blender_detect,
            commands::blender::blender_install,
            commands::blender::model3d_run,
            commands::blender::model3d_cancel,
            commands::blender::model3d_list,
            commands::blender::model3d_place,
            commands::blender::model3d_trash,
            commands::blender::model3d_duplicate,
            sprites2d::char2d_list,
            sprites2d::char2d_sheet,
            sprites2d::char2d_place,
            sprites2d::char2d_trash,
            sprites2d::char2d_duplicate,
            eod::eod_status,
            eod::eod_install,
            eod::eod_install_brain,
            eod::eod_brain_ready,
            eod::eod_list,
            eod::eod_render,
            commands::installer::godot_install,
            commands::installer::godot_installed,
            commands::installer::godot_templates_ok,
            commands::godot::godot_export_web,
            commands::godot::web_root_register,
            commands::godot::watch_start,
            commands::godot::godot_bridge_installed,
            commands::godot::godot_install_bridge,
            commands::godot::godot_run_native,
            commands::godot::godot_set_bounds,
            commands::godot::game_window_open,
            commands::godot::game_window_eval,
            commands::godot::game_window_close,
            commands::godot::godot_patch,
            commands::godot::godot_stop,
            commands::discord::discord_connect,
            commands::discord::discord_get,
            commands::discord::discord_send_message,
            commands::discord::discord_attachment,
            commands::remote::remote_start,
            commands::update::app_install_update,
            commands::remote::remote_link,
            commands::remote::remote_stop,
            commands::remote::remote_publish,
            commands::remote::remote_take,
            commands::remote::remote_answer,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Lemon Studio")
        .run(|app, event| {
            // Child processes must not outlive the app.
            if let tauri::RunEvent::Exit = event {
                godot::native::stop(&app.state::<godot::native::GodotNative>(), &app.state::<PtyManager>());
                app.state::<PtyManager>().kill_all();
                commands::exec::kill_all(&app.state::<commands::exec::Runs>());
                app.state::<commands::blender::ModelRuns>().kill_all();
            }
        });
}
