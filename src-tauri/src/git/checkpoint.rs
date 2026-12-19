//! Turn checkpoints: snapshot the working tree as an unreferenced git tree object using a
//! temporary index, so neither the working tree nor the real index is touched.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Change {
    pub status: String,
    pub path: String,
}

fn run_idx(repo: &str, idx: &Path, args: &[&str]) -> Result<String, String> {
    let out = crate::process::command("git")
        .arg("-C")
        .arg(repo)
        .args(args)
        .env("GIT_INDEX_FILE", idx)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .output()
        .map_err(|e| format!("git not available: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

/// Writes the current working tree (respecting .gitignore) as a tree object; returns its sha.
/// Uses a temporary copy of the index, so the real index and working tree are untouched.
// ponytail: trees are unreferenced objects; git keeps them >= 2 weeks (gc.pruneExpire) | upgrade: write refs/lemon/* if users need older undo
pub fn snapshot(repo: &str) -> Result<String, String> {
    let raw = super::git(repo, &["rev-parse", "--git-path", "index"])?;
    let raw = raw.trim();
    let real: PathBuf = if Path::new(raw).is_absolute() { raw.into() } else { Path::new(repo).join(raw) };
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = std::env::temp_dir().join(format!("lemon-idx-{}-{nanos}", std::process::id()));
    if real.is_file() {
        let _ = std::fs::copy(&real, &tmp);
    }
    let res = run_idx(repo, &tmp, &["add", "-A"]).and_then(|_| run_idx(repo, &tmp, &["write-tree"]));
    let _ = std::fs::remove_file(&tmp);
    Ok(res?.trim().to_string())
}

pub fn changes(repo: &str, before: &str, after: &str) -> Result<Vec<Change>, String> {
    let out = super::git(repo, &["-c", "core.quotepath=off", "diff", "--name-status", "--no-renames", before, after])?;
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
        super::git(repo, &args)?;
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
