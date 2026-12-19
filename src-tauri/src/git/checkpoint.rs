//! Turn checkpoints: snapshot the working tree as an unreferenced git tree object using a
//! temporary index, so neither the working tree nor the real index is touched.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Change {
    pub status: String,
    pub path: String,
}

/// Projects without git get a shadow repo owned by Lemon Engine (outside the project), so undo and
/// design protection work everywhere without ever creating a .git inside the user's project.
fn shadow_dir(repo: &str) -> Option<PathBuf> {
    let inside = crate::process::command("git").arg("-C").arg(repo).args(["rev-parse", "--is-inside-work-tree"]).output().ok()?;
    if inside.status.success() {
        return None;
    }
    let root = std::env::var_os("LEMON_SHADOW_DIR").map(PathBuf::from).or_else(|| {
        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(|h| PathBuf::from(h).join(".lemon-engine").join("shadow"))
    })?;
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    Path::new(repo).canonicalize().unwrap_or_else(|_| repo.into()).hash(&mut h);
    let dir = root.join(format!("{:016x}", h.finish()));
    if !dir.join("HEAD").is_file() {
        std::fs::create_dir_all(&dir).ok()?;
        let ok = crate::process::command("git").args(["init", "-q", "--bare"]).arg(&dir).status().ok()?.success();
        if !ok {
            return None;
        }
        let _ = crate::process::command("git").arg("--git-dir").arg(&dir).args(["config", "core.bare", "false"]).status();
        let _ = std::fs::create_dir_all(dir.join("info"));
        let _ = std::fs::write(dir.join("info/exclude"), ".godot/\n.import/\n*.lemon-tmp\n.DS_Store\n");
    }
    Some(dir)
}

/// `git` for checkpoints: the project's own repo, or its shadow repo.
fn cmd(repo: &str) -> std::process::Command {
    let mut c = crate::process::command("git");
    match shadow_dir(repo) {
        Some(dir) => {
            c.arg("--git-dir").arg(dir).arg("--work-tree").arg(repo);
        }
        None => {
            c.arg("-C").arg(repo);
        }
    }
    c.current_dir(repo).env("GIT_TERMINAL_PROMPT", "0").env("GIT_OPTIONAL_LOCKS", "0");
    c
}

fn run(repo: &str, idx: Option<&Path>, args: &[&str]) -> Result<String, String> {
    let mut c = cmd(repo);
    c.args(args);
    if let Some(i) = idx {
        c.env("GIT_INDEX_FILE", i);
    }
    let out = c.output().map_err(|e| format!("git not available: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

fn run_idx(repo: &str, idx: &Path, args: &[&str]) -> Result<String, String> {
    run(repo, Some(idx), args)
}

/// Writes the current working tree (respecting .gitignore) as a tree object; returns its sha.
/// Uses a temporary copy of the index, so the real index and working tree are untouched.
// ponytail: trees are unreferenced objects; git keeps them >= 2 weeks (gc.pruneExpire) | upgrade: write refs/lemon/* if users need older undo
pub fn snapshot(repo: &str) -> Result<String, String> {
    let raw = run(repo, None, &["rev-parse", "--git-path", "index"])?;
    let raw = raw.trim();
    let real: PathBuf = if Path::new(raw).is_absolute() { raw.into() } else { Path::new(repo).join(raw) };
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = std::env::temp_dir().join(format!("lemon-idx-{}-{nanos}", std::process::id()));
    if real.is_file() {
        let _ = std::fs::copy(&real, &tmp);
    }
    let res = run_idx(repo, &tmp, &["add", "-A"]).and_then(|_| run_idx(repo, &tmp, &["write-tree"]));
    // Shadow repos own their index: keep it so the next snapshot only re-hashes changed files.
    if res.is_ok() && shadow_dir(repo).is_some() {
        let _ = std::fs::copy(&tmp, &real);
    }
    let _ = std::fs::remove_file(&tmp);
    Ok(res?.trim().to_string())
}

pub fn changes(repo: &str, before: &str, after: &str) -> Result<Vec<Change>, String> {
    let out = run(repo, None, &["-c", "core.quotepath=off", "diff", "--name-status", "--no-renames", before, after])?;
    Ok(out
        .lines()
        .filter_map(|l| {
            let (st, path) = l.split_once('\t')?;
            Some(Change { status: st.chars().next()?.to_string(), path: path.to_string() })
        })
        .collect())
}

pub fn restore(repo: &str, before: &str, changes: &[Change]) -> Result<(), String> {
    let mut back: Vec<&str> = Vec::new();
    for c in changes {
        if c.path.is_empty() || c.path.starts_with('/') || c.path.split('/').any(|p| p == ".." || p == ".git") {
            return Err(format!("Ruta no válida: {}", c.path));
        }
        match c.status.as_str() {
            "A" => match std::fs::remove_file(Path::new(repo).join(&c.path)) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.to_string()),
            },
            "M" | "D" => back.push(&c.path),
            _ => {}
        }
    }
    let src = format!("--source={before}");
    for chunk in back.chunks(100) {
        let mut args = vec!["restore", src.as_str(), "--worktree", "--"];
        args.extend(chunk.iter().copied());
        run(repo, None, &args)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn sh(repo: &Path, args: &[&str]) -> String {
        crate::git::git(repo.to_str().unwrap(), args).unwrap()
    }

    fn temp_repo(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("lemon-cp-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        sh(&d, &["init", "-q", "-b", "main"]);
        sh(&d, &["config", "user.email", "t@t"]);
        sh(&d, &["config", "user.name", "t"]);
        sh(&d, &["config", "commit.gpgsign", "false"]);
        d
    }

    // lemon-motor-app-AC-undo lemon-motor-app-AC-4
    // lemon-agent-AC-4
    #[test]
    fn works_without_git_through_a_shadow_repo_outside_the_project() {
        let base = std::env::temp_dir().join(format!("lemon-shadow-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let proj = base.join("Juego");
        fs::create_dir_all(proj.join("art")).unwrap();
        fs::create_dir_all(proj.join(".godot")).unwrap();
        fs::write(proj.join("art/eva.png"), "eva-v1").unwrap();
        fs::write(proj.join(".godot/cache"), "x").unwrap();
        std::env::set_var("LEMON_SHADOW_DIR", base.join("shadow"));
        let repo = proj.to_str().unwrap();
        let before = snapshot(repo).unwrap();
        fs::write(proj.join("art/eva.png"), "eva-ROTA").unwrap();
        fs::write(proj.join("art/nuevo.png"), "n").unwrap();
        fs::write(proj.join(".godot/cache"), "y").unwrap();
        let after = snapshot(repo).unwrap();
        let mut ch = changes(repo, &before, &after).unwrap();
        ch.sort_by(|x, y| x.path.cmp(&y.path));
        assert_eq!(ch, vec![Change { status: "M".into(), path: "art/eva.png".into() }, Change { status: "A".into(), path: "art/nuevo.png".into() }]);
        restore(repo, &before, &ch[..1]).unwrap();
        assert_eq!(fs::read_to_string(proj.join("art/eva.png")).unwrap(), "eva-v1");
        assert!(!proj.join(".git").exists(), "the project is never turned into a git repo");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn snapshot_changes_restore_roundtrip() {
        let d = temp_repo("rt");
        fs::write(d.join("a.txt"), "orig-a").unwrap();
        fs::write(d.join("b.txt"), "orig-b").unwrap();
        fs::write(d.join(".gitignore"), ".godot/\n").unwrap();
        sh(&d, &["add", "-A"]);
        sh(&d, &["commit", "-q", "-m", "init"]);
        let repo = d.to_str().unwrap();
        let before = snapshot(repo).unwrap();
        fs::write(d.join("a.txt"), "changed").unwrap();
        fs::write(d.join("new.txt"), "new").unwrap();
        fs::remove_file(d.join("b.txt")).unwrap();
        fs::create_dir_all(d.join(".godot")).unwrap();
        fs::write(d.join(".godot/cache"), "x").unwrap();
        let after = snapshot(repo).unwrap();
        let mut ch = changes(repo, &before, &after).unwrap();
        ch.sort_by(|x, y| x.path.cmp(&y.path));
        assert_eq!(
            ch,
            vec![
                Change { status: "M".into(), path: "a.txt".into() },
                Change { status: "D".into(), path: "b.txt".into() },
                Change { status: "A".into(), path: "new.txt".into() },
            ]
        );
        restore(repo, &before, &ch).unwrap();
        assert_eq!(fs::read_to_string(d.join("a.txt")).unwrap(), "orig-a");
        assert_eq!(fs::read_to_string(d.join("b.txt")).unwrap(), "orig-b");
        assert!(!d.join("new.txt").exists());
        assert!(d.join(".godot/cache").exists());
        let _ = fs::remove_dir_all(&d);
    }

    // lemon-motor-app-AC-undo lemon-motor-app-AC-4
    #[test]
    fn snapshot_does_not_touch_status_or_index() {
        let d = temp_repo("st");
        fs::write(d.join("a.txt"), "1").unwrap();
        sh(&d, &["add", "-A"]);
        sh(&d, &["commit", "-q", "-m", "init"]);
        fs::write(d.join("untracked.txt"), "u").unwrap();
        fs::write(d.join("a.txt"), "2").unwrap();
        let before = sh(&d, &["status", "--porcelain"]);
        snapshot(d.to_str().unwrap()).unwrap();
        assert_eq!(sh(&d, &["status", "--porcelain"]), before);
        assert!(before.contains("?? untracked.txt"));
        let _ = fs::remove_dir_all(&d);
    }
}
