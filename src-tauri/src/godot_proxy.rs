//! The Godot that agents get as `$GODOT`: the studio's own executable in a small proxy mode
//! (chosen in main() before the app starts, when LEMON_GODOT_REAL is set). It runs the real Godot
//! with the same arguments, output and exit code, and adds three things:
//! - A queue: at most a few Godot processes from agents at once (an agent once opened ~30 and the
//!   PC sat at 99 %). Extra ones wait for a free slot instead of failing, so no work is lost.
//! - No focus stealing: a window Godot opens goes behind, and focus returns to where it was
//!   (Lemon Studio, or whatever the user was using).
//! - No orphans: if the agent's command is killed (timeout, stop), its Godot dies with it.

use std::ffi::OsString;
use std::fs::File;
use std::path::PathBuf;
use std::process::Command;
use std::time::{Duration, Instant};

/// Real Godot executable; its presence switches the studio executable into proxy mode.
pub const REAL: &str = "LEMON_GODOT_REAL";
/// Optional override of how many agent Godots may run at once.
const MAX_ENV: &str = "LEMON_GODOT_MAX";

pub fn wanted() -> bool {
    std::env::var_os(REAL).is_some_and(|v| !v.is_empty())
}

/// Default slots: a quarter of the CPU threads, between 2 and 4.
fn max_slots() -> usize {
    if let Some(n) = std::env::var(MAX_ENV).ok().and_then(|v| v.parse::<usize>().ok()).filter(|n| (1..=32).contains(n)) {
        return n;
    }
    let cpus = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    (cpus / 4).clamp(2, 4)
}

/// Waits for a free slot (an OS file lock, released even if this process is killed).
fn acquire_slot() -> Option<File> {
    let dir: PathBuf = std::env::temp_dir().join("lemon-godot-slots");
    std::fs::create_dir_all(&dir).ok()?;
    let max = max_slots();
    let started = Instant::now();
    let mut told = false;
    loop {
        for i in 0..max {
            let Ok(f) = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(dir.join(format!("slot{i}.lock"))) else { continue };
            if f.try_lock().is_ok() {
                if told {
                    eprintln!("[Lemon] Turno conseguido tras {:.0} s; arrancando Godot.", started.elapsed().as_secs_f64());
                }
                return Some(f);
            }
        }
        if !told {
            eprintln!("[Lemon] Ya hay {max} Godot de agentes en marcha: este espera su turno (no se cancela).");
            told = true;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// Runs the real Godot through the queue. Returns its exit code.
pub fn run() -> i32 {
    let real = std::env::var_os(REAL).unwrap_or_default();
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let _slot = acquire_slot();
    let mut cmd = Command::new(&real);
    cmd.args(&args).env_remove(REAL);
    #[cfg(windows)]
    let before = focus::foreground();
    #[cfg(target_os = "macos")]
    let before = focus::front_app();
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[Lemon] No se pudo iniciar Godot ({}): {e}", PathBuf::from(&real).display());
            return 127;
        }
    };
    #[cfg(windows)]
    let _job = focus::kill_with_us(&child);
    let done = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    #[cfg(any(windows, target_os = "macos"))]
    let watcher = {
        let (done, pid) = (done.clone(), child.id());
        std::thread::spawn(move || focus::keep_behind(pid, before, &done))
    };
    let code = child.wait().ok().and_then(|s| s.code()).unwrap_or(1);
    done.store(true, std::sync::atomic::Ordering::SeqCst);
    #[cfg(any(windows, target_os = "macos"))]
    let _ = watcher.join();
    code
}

#[cfg(windows)]
mod focus {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::*;

    pub fn foreground() -> isize {
        unsafe { GetForegroundWindow().0 as isize }
    }

    /// Kill-on-close job: when this proxy dies (agent stopped, timeout), Godot goes with it.
    pub fn kill_with_us(child: &std::process::Child) -> Option<isize> {
        use std::os::windows::io::AsRawHandle;
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::{CloseHandle, HANDLE};
        use windows::Win32::System::JobObjects::*;
        unsafe {
            let job = CreateJobObjectW(None, PCWSTR::null()).ok()?;
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let set = SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const core::ffi::c_void, std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32);
            if set.and_then(|_| AssignProcessToJobObject(job, HANDLE(child.as_raw_handle() as *mut core::ffi::c_void))).is_err() {
                let _ = CloseHandle(job);
                return None;
            }
            Some(job.0 as isize)
        }
    }

    struct Find { pid: u32, out: Vec<isize> }

    unsafe extern "system" fn each(h: HWND, data: LPARAM) -> BOOL {
        let f = &mut *(data.0 as *mut Find);
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, Some(&mut pid));
        if pid == f.pid && IsWindowVisible(h).as_bool() && GetWindow(h, GW_OWNER).map(|o| o.0.is_null()).unwrap_or(true) {
            f.out.push(h.0 as isize);
        }
        BOOL(1)
    }

    fn windows_of(pid: u32) -> Vec<isize> {
        let mut f = Find { pid, out: Vec::new() };
        unsafe { let _ = EnumWindows(Some(each), LPARAM(&mut f as *mut Find as isize)); }
        f.out
    }

    /// Gives the foreground back to `to` (Windows only lets the foreground's input queue do it,
    /// so join Godot's queue for the call).
    fn give_back(to: isize) {
        unsafe {
            let to = HWND(to as *mut core::ffi::c_void);
            if !IsWindow(Some(to)).as_bool() { return }
            let fg = GetForegroundWindow();
            let fg_thread = GetWindowThreadProcessId(fg, None);
            let me = GetCurrentThreadId();
            let joined = fg_thread != 0 && fg_thread != me && AttachThreadInput(me, fg_thread, true).as_bool();
            let _ = SetForegroundWindow(to);
            let _ = BringWindowToTop(to);
            if joined { let _ = AttachThreadInput(me, fg_thread, false); }
        }
    }

    /// Every new Godot window goes behind; if it took the focus while new, the focus goes back.
    /// Clicking a Godot window later still works: only its first seconds are corrected.
    pub fn keep_behind(pid: u32, before: isize, done: &AtomicBool) {
        let mut seen: HashMap<isize, Instant> = HashMap::new();
        let started = Instant::now();
        while !done.load(Ordering::SeqCst) {
            for h in windows_of(pid) {
                seen.entry(h).or_insert_with(|| {
                    unsafe {
                        let _ = SetWindowPos(HWND(h as *mut core::ffi::c_void), Some(HWND_BOTTOM), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                    }
                    Instant::now()
                });
            }
            let fg = foreground();
            if before != 0 && fg != before && seen.get(&fg).is_some_and(|t| t.elapsed() < Duration::from_secs(3)) {
                give_back(before);
                unsafe {
                    let _ = SetWindowPos(HWND(fg as *mut core::ffi::c_void), Some(HWND_BOTTOM), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                }
            }
            std::thread::sleep(if started.elapsed() < Duration::from_secs(15) { Duration::from_millis(30) } else { Duration::from_millis(250) });
        }
    }
}

#[cfg(target_os = "macos")]
mod focus {
    use std::process::Command;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};

    fn lsappinfo(args: &[&str]) -> String {
        Command::new("/usr/bin/lsappinfo").args(args).output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default()
    }

    /// The frontmost app: (pid, bundle path).
    pub fn front_app() -> Option<(u32, String)> {
        let asn = lsappinfo(&["front"]);
        if asn.is_empty() { return None }
        let info = lsappinfo(&["info", "-only", "pid", &asn]);
        let pid = info.rsplit('=').next()?.trim().parse::<u32>().ok()?;
        let path = lsappinfo(&["info", "-only", "bundlepath", &asn]);
        let path = path.rsplit('=').next()?.trim().trim_matches('"').to_string();
        (!path.is_empty()).then_some((pid, path))
    }

    /// While Godot starts, if it becomes the frontmost app, the app that was in front comes back.
    pub fn keep_behind(pid: u32, before: Option<(u32, String)>, done: &AtomicBool) {
        let Some((front_pid, path)) = before else { return };
        if front_pid == pid { return }
        let started = Instant::now();
        let mut given = 0;
        while !done.load(Ordering::SeqCst) && started.elapsed() < Duration::from_secs(8) && given < 3 {
            if front_app().is_some_and(|(p, _)| p == pid) {
                let _ = Command::new("/usr/bin/open").args(["-a", &path]).status();
                given += 1;
            }
            std::thread::sleep(Duration::from_millis(150));
        }
    }
}
