//! Thin, safe wrapper over the system `git` CLI. No shell is involved: arguments are
//! passed directly and user-supplied paths always follow `--`.
mod branches;
pub mod checkpoint;
mod extra;
mod parse;
mod remote;

pub use remote::*;

pub use extra::*;

pub use branches::{add_worktree, branches, create as create_branch, remove_worktree, switch as switch_branch, worktrees, Branch, Worktree};

use parse::{parse_log, parse_status};
pub use parse::{Commit, GitStatus};
use std::path::Path;

const MAX_DIFF: usize = 256 * 1024;

/// Subcommands that talk to a remote: they get a longer limit, and stall detection.
const NETWORK: &[&str] = &["fetch", "pull", "push", "ls-remote", "clone", "remote"];
const LOCAL_LIMIT: std::time::Duration = std::time::Duration::from_secs(120);
const NETWORK_LIMIT: std::time::Duration = std::time::Duration::from_secs(240);

/// SSH must fail instead of waiting on a prompt nobody sees (host key, passphrase): that hang
/// left pulls spinning forever and stopped the background fetch until a restart. Respects an
/// ssh command the user configured.
fn ssh_command() -> Option<&'static str> {
    static USER_SET: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    let user = *USER_SET.get_or_init(|| {
        std::env::var_os("GIT_SSH_COMMAND").is_some()
            || std::env::var_os("GIT_SSH").is_some()
            || crate::process::command("git").args(["config", "--global", "--get", "core.sshCommand"]).stdin(std::process::Stdio::null()).output().map(|o| o.status.success()).unwrap_or(false)
    });
    (!user).then_some("ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=3")
}

/// One network operation per repository at a time: the background fetch and a pull started by the
/// user used to collide on git's ref locks ("cannot lock ref…").
fn network_lock(repo: &str) -> std::sync::Arc<std::sync::Mutex<()>> {
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};
    static LOCKS: Mutex<Option<HashMap<String, Arc<Mutex<()>>>>> = Mutex::new(None);
    let mut g = LOCKS.lock().unwrap_or_else(|e| e.into_inner());
    g.get_or_insert_with(HashMap::new).entry(repo.to_string()).or_default().clone()
}

pub(crate) fn git(repo: &str, args: &[&str]) -> Result<String, String> {
    if !Path::new(repo).is_dir() {
        return Err(format!("not a folder: {repo}"));
    }
    let mut cmd = crate::process::command("git");
    // Keep diagnostics stable for the non-repository check, including localized Git installs.
    cmd.env("LC_ALL", "C").arg("-C").arg(repo);
    // With Git Credential Manager installed, add it as a helper so browser sign-ins are used.
    if let Some(gcm) = remote::gcm_path() {
        cmd.arg("-c").arg(format!("credential.helper={}", gcm.display()));
    }
    let network = args.first().is_some_and(|a| NETWORK.contains(a));
    if network {
        // A connection that stops moving data is dropped (instead of waiting forever).
        cmd.args(["-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=60"]);
        if let Some(ssh) = ssh_command() {
            cmd.env("GIT_SSH_COMMAND", ssh);
        }
    }
    cmd.args(args)
        // Never block on an interactive credential prompt; the UI reports the error instead.
        .env("GIT_TERMINAL_PROMPT", "0")
        // Never pop a browser login from a background git call; Lemon Studio asks first (withAuth).
        .env("GCM_INTERACTIVE", "never")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(std::process::Stdio::null());
    let lock = network.then(|| network_lock(repo));
    let _held = lock.as_ref().map(|l| l.lock().unwrap_or_else(|e| e.into_inner()));
    let out = output_within(cmd, if network { NETWORK_LIMIT } else { LOCAL_LIMIT })
        .map_err(|e| if e.starts_with("timeout") { format!("git {} no respondió a tiempo y se canceló. Comprueba la conexión y vuelve a intentarlo.", args.first().unwrap_or(&"")) } else { e })?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if err.is_empty() { format!("git {} failed", args.first().unwrap_or(&"")) } else { err })
    }
}

/// Runs a command with a time limit; on timeout kills it with its children (ssh, git-remote-https).
pub(crate) fn output_within(mut cmd: std::process::Command, limit: std::time::Duration) -> Result<std::process::Output, String> {
    use std::io::Read;
    use std::process::Stdio;
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("git not available: {e}"))?;
    let mut so = child.stdout.take();
    let mut se = child.stderr.take();
    let out_t = std::thread::spawn(move || { let mut v = Vec::new(); if let Some(s) = so.as_mut() { let _ = s.read_to_end(&mut v); } v });
    let err_t = std::thread::spawn(move || { let mut v = Vec::new(); if let Some(s) = se.as_mut() { let _ = s.read_to_end(&mut v); } v });
    let start = std::time::Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if start.elapsed() < limit => std::thread::sleep(std::time::Duration::from_millis(15)),
            Ok(None) => {
                let pid = child.id();
                #[cfg(windows)]
                let _ = crate::process::command("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).output();
                #[cfg(unix)]
                let _ = crate::process::command("kill").args(["-KILL", &format!("-{pid}")]).output();
                let _ = child.kill();
                let _ = child.wait();
                return Err("timeout".into());
            }
            Err(e) => return Err(e.to_string()),
        }
    };
    Ok(std::process::Output { status, stdout: out_t.join().unwrap_or_default(), stderr: err_t.join().unwrap_or_default() })
}

pub fn status(repo: &str) -> Result<Option<GitStatus>, String> {
    let raw = match git(repo, &["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"]) {
        Ok(r) => r,
        Err(e) if e.contains("not a git repository") => return Ok(None),
        Err(e) => return Err(e),
    };
    let mut s = parse_status(&raw);
    s.last_commit = log(repo, 1).ok().and_then(|mut v| v.pop());
    Ok(Some(s))
}

pub fn log(repo: &str, n: u32) -> Result<Vec<Commit>, String> {
    log_page(repo, 0, n, None)
}

/// One page of history (`skip` for "load more"), optionally of another branch/ref.
pub fn log_page(repo: &str, skip: u32, n: u32, rev: Option<&str>) -> Result<Vec<Commit>, String> {
    let n = n.clamp(1, 500).to_string();
    let skip = format!("--skip={skip}");
    let mut args = vec!["log", "-n", &n, &skip, "--format=%H%x1f%h%x1f%an%x1f%at%x1f%s%x1f%D%x1e"];
    if let Some(r) = rev {
        extra::validate_ref(repo, r)?;
        args.push(r);
    }
    match git(repo, &args) {
        Ok(raw) => Ok(parse_log(&raw)),
        // Fresh repo without commits.
        Err(e) if e.contains("does not have any commits") => Ok(vec![]),
        Err(e) => Err(e),
    }
}

pub fn diff(repo: &str, file: &str, staged: bool, untracked: bool) -> Result<String, String> {
    let mut out = if untracked {
        let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
        // `--no-index` exits 1 when files differ, which is the normal case here.
        let o = crate::process::command("git")
            .arg("-C")
            .arg(repo)
            .args(["diff", "--no-color", "--no-index", "--", null, file])
            .output()
            .map_err(|e| e.to_string())?;
        String::from_utf8_lossy(&o.stdout).into_owned()
    } else if staged {
        git(repo, &["diff", "--no-color", "--cached", "--", file])?
    } else {
        git(repo, &["diff", "--no-color", "--", file])?
    };
    if out.len() > MAX_DIFF {
        out.truncate(out.floor_char_boundary(MAX_DIFF));
        out.push_str("\n… diff truncated …\n");
    }
    Ok(out)
}

pub fn stage(repo: &str, files: &[String]) -> Result<(), String> {
    let mut args = vec!["add", "-A", "--"];
    args.extend(files.iter().map(String::as_str));
    git(repo, &args).map(|_| ())
}

pub fn unstage(repo: &str, files: &[String]) -> Result<(), String> {
    let mut args = vec!["restore", "--staged", "--"];
    args.extend(files.iter().map(String::as_str));
    git(repo, &args).map(|_| ())
}

/// Throws away local changes: `restore` back to HEAD (staged + working tree), `remove` files
/// that were added but never committed, `clean` untracked files.
pub fn discard(repo: &str, restore: &[String], remove: &[String], clean: &[String]) -> Result<(), String> {
    let with = |base: &[&'static str], files: &[String]| -> Result<(), String> {
        if files.is_empty() {
            return Ok(());
        }
        let mut args: Vec<&str> = base.to_vec();
        args.push("--");
        args.extend(files.iter().map(String::as_str));
        git(repo, &args).map(|_| ())
    };
    with(&["restore", "--source=HEAD", "--staged", "--worktree"], restore)?;
    with(&["rm", "-f", "-q"], remove)?;
    with(&["clean", "-f", "-q"], clean)
}

pub fn commit(repo: &str, message: &str) -> Result<(), String> {
    if message.trim().is_empty() {
        return Err("commit message is empty".into());
    }
    git(repo, &["commit", "-m", message]).map(|_| ())
}

pub fn push(repo: &str) -> Result<String, String> {
    // First push of a new branch: set upstream to origin automatically.
    match git(repo, &["push"]) {
        Err(e) if e.contains("has no upstream branch") => {
            let branch = git(repo, &["rev-parse", "--abbrev-ref", "HEAD"])?;
            git(repo, &["push", "-u", "origin", branch.trim()])
        }
        r => r,
    }
}

fn current_branch(repo: &str) -> Result<String, String> {
    let branch = git(repo, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    let branch = branch.trim();
    if branch.is_empty() || branch == "HEAD" {
        return Err("No estás en una rama. Elige una y vuelve a intentar.".into());
    }
    Ok(branch.to_string())
}

fn no_upstream(err: &str) -> bool {
    err.contains("no tracking") || err.contains("no upstream") || err.contains("There is no tracking")
}

/// Fetch, then pull. On conflicts the rebase or merge is aborted so the branch stays as it was.
fn pull_with(repo: &str, rebase: bool) -> Result<String, String> {
    let branch = current_branch(repo)?;
    git(repo, &["fetch", "--prune", "origin"]).map_err(|e| format!("No se pudo conectar con origin: {e}"))?;
    let args_tracked: &[&str] = if rebase { &["pull", "--rebase", "--autostash"] } else { &["pull", "--autostash"] };
    let pulled = match git(repo, args_tracked) {
        Err(e) if no_upstream(&e) => {
            if rebase {
                git(repo, &["pull", "--rebase", "--autostash", "origin", &branch])
            } else {
                git(repo, &["pull", "--autostash", "origin", &branch])
            }
        }
        other => other,
    };
    let dirty = git(repo, &["ls-files", "--unmerged"]).ok().map(|s| !s.trim().is_empty()).unwrap_or(false);
    let conflicted = pulled.as_ref().err().is_some_and(|e| e.contains("CONFLICT") || e.contains("could not apply"));
    if dirty || conflicted {
        let _ = git(repo, &["rebase", "--abort"]);
        let _ = git(repo, &["merge", "--abort"]);
        return Err("Hay conflictos al traer los cambios. Tu rama se ha dejado como estaba.".into());
    }
    pulled
}

pub fn pull_rebase(repo: &str) -> Result<String, String> {
    pull_with(repo, true)
}

pub fn pull(repo: &str) -> Result<String, String> {
    pull_with(repo, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_within_kills_on_timeout() {
        let mut c = crate::process::command(if cfg!(windows) { "ping" } else { "sleep" });
        if cfg!(windows) { c.args(["-n", "30", "127.0.0.1"]); } else { c.arg("30"); }
        let t = std::time::Instant::now();
        assert_eq!(output_within(c, std::time::Duration::from_millis(300)).unwrap_err(), "timeout");
        assert!(t.elapsed() < std::time::Duration::from_secs(10));
    }

    #[test]
    fn pull_rebase_keeps_local_commits_and_uncommitted_work() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().to_str().unwrap();
        git(base, &["init", "-q", "-b", "main", "friend"]).unwrap();
        let friend = dir.path().join("friend");
        let remote = friend.to_str().unwrap();
        let setup = |repo: &str| {
            git(repo, &["config", "user.email", "test@example.com"]).unwrap();
            git(repo, &["config", "user.name", "Test"]).unwrap();
            git(repo, &["config", "commit.gpgsign", "false"]).unwrap();
        };
        setup(remote);
        std::fs::write(friend.join("work"), "base").unwrap();
        git(remote, &["add", "work"]).unwrap();
        commit(remote, "base").unwrap();
        git(base, &["clone", "-q", "friend", "mine"]).unwrap();
        let mine = dir.path().join("mine");
        let repo = mine.to_str().unwrap();
        setup(repo);
        for (root, file) in [(&friend, "remote"), (&mine, "local")] {
            std::fs::write(root.join(file), file).unwrap();
            git(root.to_str().unwrap(), &["add", file]).unwrap();
            commit(root.to_str().unwrap(), file).unwrap();
        }
        std::fs::write(mine.join("work"), "pending").unwrap();
        pull_rebase(repo).unwrap();
        assert_eq!(std::fs::read_to_string(mine.join("work")).unwrap(), "pending");
        assert!(mine.join("remote").is_file() && mine.join("local").is_file());
        assert_eq!(git(repo, &["log", "-2", "--format=%s"]).unwrap(), "local\nremote\n");
    }

    #[test]
    fn end_to_end_in_temp_repo() {
        let dir = std::env::temp_dir().join(format!("lemon-git-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let repo = dir.to_str().unwrap();
        git(repo, &["init", "-q", "-b", "main"]).unwrap();
        git(repo, &["config", "user.email", "t@example.com"]).unwrap();
        git(repo, &["config", "user.name", "T"]).unwrap();

        std::fs::write(dir.join("a.txt"), "hello\n").unwrap();
        let s = status(repo).unwrap().unwrap();
        assert_eq!(s.branch.as_deref(), Some("main"));
        assert_eq!(s.files.len(), 1);
        assert!(s.files[0].untracked);
        assert!(diff(repo, "a.txt", false, true).unwrap().contains("+hello"));

        stage(repo, &["a.txt".into()]).unwrap();
        assert!(status(repo).unwrap().unwrap().files[0].staged);
        commit(repo, "first").unwrap();
        let s = status(repo).unwrap().unwrap();
        assert!(s.files.is_empty());
        assert_eq!(s.last_commit.unwrap().subject, "first");

        std::fs::write(dir.join("a.txt"), "hello\nworld\n").unwrap();
        assert!(diff(repo, "a.txt", false, false).unwrap().contains("+world"));
        // A filename that looks like an option is treated as a path, not a flag.
        assert!(stage(repo, &["--version".into()]).is_err());
        let _ = std::fs::remove_dir_all(dir);
    }
}

const MAX_FILES: usize = 50_000;
const SKIP_DIRS: [&str; 9] = [".git", "node_modules", "target", "dist", "build", ".next", ".venv", "Pods", ".gradle"];

/// Project files for quick-open: tracked + untracked-not-ignored in a git repo,
/// otherwise a bounded walk that skips dependency/build folders. Paths are relative.
pub fn list_files(repo: &str) -> Result<Vec<String>, String> {
    if let Ok(raw) = git(repo, &["ls-files", "--cached", "--others", "--exclude-standard", "-z"]) {
        let mut v: Vec<String> = raw.split('\0').filter(|s| !s.is_empty()).take(MAX_FILES).map(String::from).collect();
        v.sort();
        v.dedup();
        return Ok(v);
    }
    let root = Path::new(repo);
    if !root.is_dir() {
        return Err(format!("not a folder: {repo}"));
    }
    let mut out = vec![];
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().into_owned();
            if p.is_dir() {
                if !SKIP_DIRS.contains(&name.as_str()) && !name.starts_with('.') {
                    stack.push(p);
                }
            } else if let Ok(rel) = p.strip_prefix(root) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
                if out.len() >= MAX_FILES {
                    return Ok(out);
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

#[cfg(test)]
mod list_files_tests {
    use super::*;

    #[test]
    fn lists_without_git_and_skips_deps() {
        let d = std::env::temp_dir().join(format!("lemon-ls-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("src")).unwrap();
        std::fs::create_dir_all(d.join("node_modules/x")).unwrap();
        std::fs::write(d.join("src/a.ts"), "").unwrap();
        std::fs::write(d.join("node_modules/x/i.js"), "").unwrap();
        std::fs::write(d.join("README.md"), "").unwrap();
        assert_eq!(list_files(d.to_str().unwrap()).unwrap(), vec!["README.md", "src/a.ts"]);
        let _ = std::fs::remove_dir_all(d);
    }
}

pub fn init(path: &str) -> Result<(), String> {
    std::fs::create_dir_all(path).map_err(|e| e.to_string())?;
    git(path, &["init", "-q", "-b", "main"]).map(|_| ())
}

pub fn clone_allowed(url: &str) -> bool {
    ["https://", "ssh://", "git@", "file://"].iter().any(|p| url.starts_with(p))
}

pub fn clone(url: &str, dest: &str) -> Result<(), String> {
    if !clone_allowed(url) {
        return Err("URL no permitida: usa https://, ssh://, git@ o file://".into());
    }
    let out = crate::process::command("git")
        .args(["clone", "--", url, dest])
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .output()
        .map_err(|e| format!("git not available: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

#[cfg(test)]
mod init_clone_tests {
    use super::*;

    // lemon-motor-app-AC-git
    #[test]
    fn clone_rejects_unsafe_urls() {
        assert!(clone_allowed("https://github.com/a/b.git"));
        assert!(clone_allowed("git@github.com:a/b.git"));
        assert!(!clone_allowed("ext::sh -c evil"));
        assert!(!clone_allowed("--upload-pack=x"));
        assert!(!clone_allowed("/local/path"));
        assert!(clone("ext::sh -c evil", "/tmp/never").is_err());
    }

    #[test]
    fn status_follows_a_relative_git_file() {
        let d = std::env::temp_dir().join(format!("lemon gitfile {}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let path = d.to_str().unwrap();
        init(path).unwrap();
        std::fs::rename(d.join(".git"), d.join(".project-git")).unwrap();
        std::fs::write(d.join(".git"), "gitdir: .project-git\n").unwrap();
        assert_eq!(status(path).unwrap().unwrap().branch.as_deref(), Some("main"));
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn init_creates_repo() {
        let d = std::env::temp_dir().join(format!("lemon-init-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        init(d.to_str().unwrap()).unwrap();
        assert!(d.join(".git").exists());
        let _ = std::fs::remove_dir_all(&d);
    }
}
