//! Debounced file watcher for the game and studio roots. Emits `project-changed { root, paths }`.
use notify_debouncer_mini::{new_debouncer, notify::{RecommendedWatcher, RecursiveMode}, DebounceEventResult, Debouncer};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Default)]
pub struct Watcher(pub Mutex<Vec<Debouncer<RecommendedWatcher>>>);

/// False for engine caches, VCS internals and editor/atomic-write temp files.
pub fn relevant(path: &Path) -> bool {
    let skip_dir = path.components().any(|c| matches!(c.as_os_str().to_str(), Some(".godot" | ".git" | ".import")));
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    !skip_dir && !name.ends_with('~') && !name.ends_with(".tmp") && !name.ends_with(".lemon-tmp")
}

pub fn start(app: &AppHandle, watcher: &Watcher, roots: Vec<String>) -> Result<(), String> {
    let mut guard = watcher.0.lock().map_err(|e| e.to_string())?;
    guard.clear();
    for root in roots {
        let app = app.clone();
        let root_key = root.clone();
        let mut deb = new_debouncer(Duration::from_millis(600), move |res: DebounceEventResult| {
            let Ok(events) = res else { return };
            let paths: Vec<String> = events
                .iter()
                .filter(|e| relevant(&e.path))
                .map(|e| e.path.to_string_lossy().into_owned())
                .collect();
            if !paths.is_empty() {
                let _ = app.emit("project-changed", serde_json::json!({ "root": root_key, "paths": paths }));
            }
        })
        .map_err(|e| e.to_string())?;
        deb.watcher()
            .watch(Path::new(&root), RecursiveMode::Recursive)
            .map_err(|e| format!("No se puede vigilar «{root}»: {e}"))?;
        guard.push(deb);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    // lemon-motor-app-AC-7
    #[test]
    fn filters_engine_and_temp_paths() {
        assert!(relevant(&PathBuf::from("/g/scripts/player.gd")));
        assert!(relevant(&PathBuf::from("/g/menu.html")));
        assert!(!relevant(&PathBuf::from("/g/.godot/imported/x.ctex")));
        assert!(!relevant(&PathBuf::from("/g/.git/index")));
        assert!(!relevant(&PathBuf::from("/g/.import/x")));
        assert!(!relevant(&PathBuf::from("/g/a.gd~")));
        assert!(!relevant(&PathBuf::from("/g/a.tmp")));
        assert!(!relevant(&PathBuf::from("/g/a.gd.lemon-tmp")));
    }
}
