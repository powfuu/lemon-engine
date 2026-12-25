mod commands;
mod fonts;
mod git;
mod godot;
mod persistence;
mod process;
mod protocol;
mod terminal;

use tauri::Manager;
use terminal::PtyManager;

#[tauri::command]
fn startup_status(app: tauri::AppHandle, message: String) {
    if let Some(splash) = app.get_webview_window("splash") {
        let text = serde_json::Value::String(message);
        let _ = splash.eval(format!("document.getElementById('startup-status').textContent = {text}"));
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
            let handle = app.handle().clone();
            // Keep the main window accessible even if frontend initialization fails.
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(12)).await;
                let _ = startup_ready(handle);
            });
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
            commands::recording::godot_web_screenshot,
            commands::recording::godot_record_start,
            commands::recording::godot_record_stop,
            commands::assets::assets_index,
            commands::assets::project_files,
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
            }
        });
}
