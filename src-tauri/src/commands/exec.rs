//! Agent shell runner: confined cwd, timeout, killable process tree, streamed output.
use super::fs::{resolve, Roots};
use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{ipc::Channel, State};

const TAIL_CHARS: usize = 30_000;

#[derive(Default, Clone)]
pub struct Runs(Arc<Mutex<HashMap<String, Run>>>);

/// Process handle used to kill a whole tree. On Windows `job` is a Job Object handle
/// (JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE); the owning `run_blocking` closes it.
#[derive(Clone)]
pub(crate) struct Run {
    pid: u32,
    /// 0 = none/closed. Terminate and close both happen under this lock.
    #[cfg(windows)]
    job: Arc<Mutex<isize>>,
}

#[derive(Serialize, Debug)]
pub struct ExecResult {
    code: Option<i32>,
    timed_out: bool,
    killed: bool,
    output: String,
}

pub(crate) fn resolve_cwd(roots: &Roots, cwd: &str) -> Result<PathBuf, String> {
    let p = resolve(roots, cwd)?;
    if p.is_dir() { Ok(p) } else { Err("cwd no es una carpeta".into()) }
}

fn kill_tree(run: &Run) {
    #[cfg(unix)]
    {
        let _ = crate::process::command("kill").args(["-KILL", &format!("-{}", run.pid)]).output();
    }
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::System::JobObjects::TerminateJobObject;
        let job = run.job.lock().unwrap();
        if *job == 0 {
            drop(job);
            let _ = crate::process::command("taskkill").args(["/T", "/F", "/PID", &run.pid.to_string()]).output();
            return;
        }
        // Terminates every process in the job, including orphaned grandchildren.
        let _ = unsafe { TerminateJobObject(HANDLE(*job as *mut core::ffi::c_void), 1) };
    }
}

/// Creates a kill-on-close job and assigns the child to it. None if any step fails (best effort).
/// ponytail: assigned after spawn (std can't expose the main thread to resume a CREATE_SUSPENDED child),
/// so a grandchild spawned in the first instants could escape the job | upgrade: raw CreateProcessW suspended.
#[cfg(windows)]
fn job_for(child: &std::process::Child) -> Option<isize> {
    use std::os::windows::io::AsRawHandle;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::*;
    unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null()).ok()?;
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let set = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        let assigned = set.and_then(|_| AssignProcessToJobObject(job, HANDLE(child.as_raw_handle() as *mut core::ffi::c_void)));
        if assigned.is_err() {
            let _ = CloseHandle(job);
            return None;
        }
        Some(job.0 as isize)
    }
}

/// Marks the run as killed (entry removed) and kills its process tree.
pub(crate) fn kill_run(runs: &Runs, run_id: &str) {
    let run = runs.0.lock().unwrap().remove(run_id);
    if let Some(run) = run {
        kill_tree(&run);
    }
}

pub(crate) fn kill_all(runs: &Runs) {
    let all: Vec<Run> = runs.0.lock().unwrap().drain().map(|(_, p)| p).collect();
    all.iter().for_each(kill_tree);
}

fn push_tail(buf: &mut String, chunk: &str) {
    buf.push_str(chunk);
    let n = buf.chars().count();
    if n > TAIL_CHARS {
        let cut = buf.char_indices().nth(n - TAIL_CHARS).map(|(i, _)| i).unwrap_or(0);
        buf.drain(..cut);
    }
}

fn pump(mut r: impl Read + Send + 'static, tail: Arc<Mutex<String>>, on_out: Arc<dyn Fn(String) + Send + Sync>) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut b = [0u8; 4096];
        while let Ok(n) = r.read(&mut b) {
            if n == 0 {
                break;
            }
            let chunk = String::from_utf8_lossy(&b[..n]).into_owned();
            push_tail(&mut tail.lock().unwrap(), &chunk);
            on_out(chunk);
        }
    })
}

pub(crate) fn run_blocking(
    runs: &Runs,
    run_id: &str,
    cwd: &std::path::Path,
    command: &str,
    timeout: Duration,
    godot: Option<String>,
    on_out: Arc<dyn Fn(String) + Send + Sync>,
) -> Result<ExecResult, String> {
    #[cfg(unix)]
    let mut cmd = {
        use std::os::unix::process::CommandExt;
        let mut c = crate::process::command("/bin/zsh");
        c.args(["-lc", command]).process_group(0);
        c
    };
    #[cfg(windows)]
    let mut cmd = {
        let mut c = crate::process::command("powershell");
        c.args(["-NoProfile", "-NonInteractive", "-Command", command]);
        c
    };
    cmd.current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("CI", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Through the proxy like Codex and Claude Code: queued, on the invisible desktop, no focus theft.
    super::codex::with_godot(&mut cmd, godot.as_deref());
    super::codex::with_tools(&mut cmd, None);
    let mut child = cmd.spawn().map_err(|e| format!("No se pudo ejecutar el comando: {e}"))?;
    #[cfg(windows)]
    let job = job_for(&child);
    let run = Run {
        pid: child.id(),
        #[cfg(windows)]
        job: Arc::new(Mutex::new(job.unwrap_or(0))),
    };
    runs.0.lock().unwrap().insert(run_id.to_string(), run.clone());
    let tail = Arc::new(Mutex::new(String::new()));
    let readers = [
        pump(child.stdout.take().unwrap(), tail.clone(), on_out.clone()),
        pump(child.stderr.take().unwrap(), tail.clone(), on_out),
    ];
    let start = Instant::now();
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) if start.elapsed() >= timeout => {
                timed_out = true;
                kill_tree(&run);
                let _ = child.kill();
                break child.wait().ok();
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => break None,
        }
    };
    // Entry already removed => agent_kill did it.
    let killed = runs.0.lock().unwrap().remove(run_id).is_none() && !timed_out;
    if !timed_out {
        // Leftover background children must not outlive the run.
        kill_tree(&run);
    }
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{CloseHandle, HANDLE};
        let mut j = run.job.lock().unwrap();
        if *j != 0 {
            let _ = unsafe { CloseHandle(HANDLE(*j as *mut core::ffi::c_void)) };
            *j = 0;
        }
    }
    // Bounded join: a grandchild holding the pipes must not block the call forever.
    let deadline = Instant::now() + Duration::from_secs(2);
    while !readers.iter().all(|r| r.is_finished()) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    let output = tail.lock().unwrap().clone();
    Ok(ExecResult { code: status.and_then(|s| s.code()), timed_out, killed, output })
}

#[tauri::command]
pub async fn agent_exec(
    state: State<'_, Runs>,
    roots: Roots,
    cwd: String,
    command: String,
    timeout_secs: u64,
    run_id: String,
    env_godot: Option<String>,
    on_out: Channel<String>,
) -> Result<ExecResult, String> {
    let dir = resolve_cwd(&roots, &cwd)?;
    let runs = state.inner().clone();
    let timeout = Duration::from_secs(timeout_secs.clamp(5, 600));
    let sink: Arc<dyn Fn(String) + Send + Sync> = Arc::new(move |c| {
        let _ = on_out.send(c);
    });
    tauri::async_runtime::spawn_blocking(move || run_blocking(&runs, &run_id, &dir, &command, timeout, env_godot, sink))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn agent_kill(state: State<'_, Runs>, run_id: String) -> Result<(), String> {
    kill_run(&state, &run_id);
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn out() -> Arc<dyn Fn(String) + Send + Sync> {
        Arc::new(|_| {})
    }
    fn cwd() -> PathBuf {
        std::env::temp_dir().canonicalize().unwrap()
    }

    // lemon-motor-app-AC-exec lemon-motor-app-AC-4
    #[test]
    fn echo_runs_and_streams() {
        let runs = Runs::default();
        let seen = Arc::new(Mutex::new(String::new()));
        let s2 = seen.clone();
        let r = run_blocking(&runs, "t1", &cwd(), "echo hola", Duration::from_secs(10), None, Arc::new(move |c| s2.lock().unwrap().push_str(&c))).unwrap();
        assert_eq!(r.code, Some(0));
        assert!(r.output.contains("hola"));
        assert!(seen.lock().unwrap().contains("hola"));
        assert!(!r.timed_out && !r.killed);
        assert!(runs.0.lock().unwrap().is_empty());
    }

    // lemon-motor-app-AC-exec lemon-motor-app-AC-4
    #[test]
    fn timeout_kills_tree() {
        let runs = Runs::default();
        let t = Instant::now();
        let r = run_blocking(&runs, "t2", &cwd(), "sleep 5 & sleep 5", Duration::from_millis(300), None, out()).unwrap();
        assert!(r.timed_out);
        assert!(t.elapsed() < Duration::from_secs(4), "took {:?}", t.elapsed());
        assert!(runs.0.lock().unwrap().is_empty());
    }

    // lemon-motor-app-AC-exec lemon-motor-app-AC-4
    #[test]
    fn kill_by_run_id() {
        let runs = Runs::default();
        let r2 = runs.clone();
        let h = std::thread::spawn(move || run_blocking(&r2, "t3", &cwd(), "sleep 5", Duration::from_secs(30), None, out()).unwrap());
        std::thread::sleep(Duration::from_millis(400));
        kill_run(&runs, "t3");
        let r = h.join().unwrap();
        assert!(r.killed && !r.timed_out);
    }

    // lemon-motor-app-AC-exec lemon-motor-app-AC-4
    #[test]
    fn env_and_stdin_and_tail() {
        let runs = Runs::default();
        let r = run_blocking(&runs, "t4", &cwd(), "echo $LEMON_GODOT_REAL $CI; echo tools=$LEMON_TOOLS; cat", Duration::from_secs(10), Some("/bin/sh".into()), out()).unwrap();
        assert!(r.output.contains("/bin/sh 1"));
        // lemon-3d-studio-AC-5: the API assistant gets the studio's tools (lemon-3d) like the CLI engines.
        assert!(r.output.contains("tools=/"), "{}", r.output);
        assert_eq!(r.code, Some(0)); // stdin is null: cat returns immediately
        let r = run_blocking(&runs, "t5", &cwd(), "yes x | head -c 40000", Duration::from_secs(10), None, out()).unwrap();
        assert!(r.output.chars().count() <= TAIL_CHARS);
    }

    // lemon-motor-app-AC-exec lemon-motor-app-AC-4
    #[test]
    fn cwd_must_be_inside_roots() {
        let g = cwd().join(format!("lemon-exec-{}", std::process::id()));
        std::fs::create_dir_all(&g).unwrap();
        let r = Roots { game: Some(g.to_string_lossy().into()), studio: None };
        assert!(resolve_cwd(&r, "..").is_err());
        assert!(resolve_cwd(&r, "/tmp").is_err());
        assert_eq!(resolve_cwd(&r, "").unwrap(), g.canonicalize().unwrap());
        std::fs::write(g.join("f"), "").unwrap();
        assert!(resolve_cwd(&r, "f").is_err());
        let _ = std::fs::remove_dir_all(&g);
    }
}
