//! The Godot that agents get as `$GODOT`: the studio's own executable in a small proxy mode
//! (chosen in main() before the app starts, when LEMON_GODOT_REAL is set). It runs the real Godot
//! with the same arguments, output and exit code, and adds three things:
//! - A queue: at most a few Godot processes from agents at once (an agent once opened ~30 and the
//!   PC sat at 99 %). Extra ones wait for a free slot instead of failing, so no work is lost.
//! - No focus stealing: on Windows Godot runs on a separate, invisible desktop of the session, so
//!   its windows never show up or take the focus (typing, a fullscreen game: nothing is touched)
//!   while it still renders (Movie Maker videos work). Elsewhere, or if that fails, a window
//!   Godot opens is sent behind and focus returns to where it was.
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
    // The studio's own integrated preview launches Godot with --embedded (drawn inside the studio via
    // a CAContext, no window of its own). The "keep behind" background logic has nothing to push
    // behind for it, and on macOS its window-order polling deadlocks the studio's webview URL-scheme
    // dispatch (the game freezes at "Conectando la imagen del juego…"). It also must run at normal
    // priority to preview smoothly. So for an embedded launch: no nice, no keep-behind.
    let embedded = args.iter().any(|a| a == "--embedded");
    let _slot = acquire_slot();
    #[cfg(windows)]
    if !embedded && std::env::var_os("LEMON_GODOT_VISIBLE").is_none() {
        if let Some(code) = hidden::run(&real, &args) {
            return code;
        }
    }
    // Below normal priority, so agent work yields to the user (typing, playing). macOS: through nice.
    // The embedded preview is the user's own game — keep it at normal priority.
    #[cfg(unix)]
    let mut cmd = if embedded {
        Command::new(&real)
    } else {
        let mut c = Command::new("nice");
        c.arg("-n").arg("10").arg(&real);
        c
    };
    #[cfg(not(unix))]
    let mut cmd = Command::new(&real);
    #[cfg(windows)]
    if !embedded {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0000_4000); // BELOW_NORMAL_PRIORITY_CLASS
    }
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
    let watcher = (!embedded).then(|| {
        let (done, pid) = (done.clone(), child.id());
        std::thread::spawn(move || focus::keep_behind(pid, before, &done))
    });
    let code = child.wait().ok().and_then(|s| s.code()).unwrap_or(1);
    done.store(true, std::sync::atomic::Ordering::SeqCst);
    #[cfg(any(windows, target_os = "macos"))]
    let _ = watcher.map(|w| w.join());
    code
}

/// Windows: Godot on its own desktop ("lemon-agents"), invisible and unable to take the focus.
#[cfg(windows)]
mod hidden {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, SetHandleInformation, HANDLE_FLAG_INHERIT};
    use windows::Win32::System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE};
    use windows::Win32::System::StationsAndDesktops::{CloseDesktop, CreateDesktopW, DESKTOP_CONTROL_FLAGS};
    use windows::Win32::System::Threading::*;

    const DESKTOP: &str = "lemon-agents";
    const GENERIC_ALL: u32 = 0x1000_0000;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }

    /// One argument quoted the way CommandLineToArgvW / the CRT parse it.
    pub(crate) fn quote(arg: &[u16], out: &mut Vec<u16>) {
        let (sp, tab, q, bs) = (b' ' as u16, b'\t' as u16, b'"' as u16, b'\\' as u16);
        if !arg.is_empty() && !arg.iter().any(|&c| c == sp || c == tab || c == q) {
            out.extend_from_slice(arg);
            return;
        }
        out.push(q);
        let mut slashes = 0;
        for &c in arg {
            if c == bs {
                slashes += 1;
                continue;
            }
            if c == q {
                out.extend(std::iter::repeat_n(bs, slashes * 2 + 1));
            } else {
                out.extend(std::iter::repeat_n(bs, slashes));
            }
            slashes = 0;
            out.push(c);
        }
        out.extend(std::iter::repeat_n(bs, slashes * 2));
        out.push(q);
    }

    /// None when the hidden launch is not possible (then the caller uses the normal one).
    pub fn run(real: &OsString, args: &[OsString]) -> Option<i32> {
        unsafe {
            let desk = CreateDesktopW(PCWSTR(wide(DESKTOP).as_ptr()), PCWSTR::null(), None, DESKTOP_CONTROL_FLAGS(0), GENERIC_ALL, None).ok()?;
            let mut cmd: Vec<u16> = Vec::new();
            quote(&real.encode_wide().collect::<Vec<_>>(), &mut cmd);
            for a in args {
                cmd.push(b' ' as u16);
                quote(&a.encode_wide().collect::<Vec<_>>(), &mut cmd);
            }
            cmd.push(0);
            let mut desk_name = wide(DESKTOP);
            let mut si = STARTUPINFOW { cb: std::mem::size_of::<STARTUPINFOW>() as u32, lpDesktop: PWSTR(desk_name.as_mut_ptr()), ..Default::default() };
            // Same output as a normal child: the agent reads Godot's logs and errors.
            let std = [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE].map(|k| GetStdHandle(k).unwrap_or_default());
            let usable = std[1..].iter().all(|h| !h.is_invalid() && !h.0.is_null());
            if usable {
                for h in std.iter().filter(|h| !h.is_invalid() && !h.0.is_null()) {
                    let _ = SetHandleInformation(*h, HANDLE_FLAG_INHERIT.0, HANDLE_FLAG_INHERIT);
                }
                si.dwFlags = STARTF_USESTDHANDLES;
                si.hStdInput = std[0];
                si.hStdOutput = std[1];
                si.hStdError = std[2];
            }
            let mut pi = PROCESS_INFORMATION::default();
            // The child must not see the proxy switch, or a Godot it spawns would loop back here.
            std::env::remove_var(super::REAL);
            // Below normal: agent work yields to whatever the user is doing (typing, a game).
            let made = CreateProcessW(PCWSTR::null(), Some(PWSTR(cmd.as_mut_ptr())), None, None, usable, BELOW_NORMAL_PRIORITY_CLASS, None, PCWSTR::null(), &si, &mut pi);
            if made.is_err() {
                std::env::set_var(super::REAL, real);
                let _ = CloseDesktop(desk);
                return None;
            }
            let _job = super::focus::kill_process_with_us(pi.hProcess);
            WaitForSingleObject(pi.hProcess, INFINITE);
            let mut code = 1u32;
            let _ = GetExitCodeProcess(pi.hProcess, &mut code);
            let _ = CloseHandle(pi.hThread);
            let _ = CloseHandle(pi.hProcess);
            let _ = CloseDesktop(desk);
            Some(code as i32)
        }
    }
}

#[cfg(windows)]
pub(crate) mod focus {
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
        kill_process_with_us(windows::Win32::Foundation::HANDLE(child.as_raw_handle() as *mut core::ffi::c_void))
    }

    pub fn kill_process_with_us(process: windows::Win32::Foundation::HANDLE) -> Option<isize> {
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::JobObjects::*;
        unsafe {
            let job = CreateJobObjectW(None, PCWSTR::null()).ok()?;
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let set = SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const core::ffi::c_void, std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32);
            if set.and_then(|_| AssignProcessToJobObject(job, process)).is_err() {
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

    /// The studio's own game (started or restarted by hot reload while the user is elsewhere):
    /// for its first seconds, if the game or the studio takes the foreground away from the app the
    /// user was in (a game, the browser…), give it back. Starting it from the studio itself is not
    /// touched (the studio was already in front), unless it is a background restart.
    pub fn guard_launch(pid: u32, background: bool) {
        let before = foreground();
        let me = std::process::id();
        let owner = |h: isize| { let mut p = 0u32; unsafe { GetWindowThreadProcessId(HWND(h as *mut core::ffi::c_void), Some(&mut p)); } p };
        if before == 0 || (owner(before) == me && !background) { return }
        std::thread::spawn(move || {
            let start = Instant::now();
            while start.elapsed() < Duration::from_secs(10) {
                let fg = foreground();
                if fg != before && fg != 0 && matches!(owner(fg), p if p == pid || (p == me && owner(before) != me)) {
                    give_back(before);
                }
                std::thread::sleep(Duration::from_millis(30));
            }
        });
    }

    /// Gives the foreground back to `to` (Windows only lets the foreground's input queue do it,
    /// so join Godot's queue for the call).
    pub(crate) fn give_back(to: isize) {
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

#[cfg(all(test, windows))]
mod tests {
    fn q(a: &str) -> String {
        let mut out = Vec::new();
        super::hidden::quote(&a.encode_utf16().collect::<Vec<_>>(), &mut out);
        String::from_utf16(&out).unwrap()
    }

    #[test]
    fn quotes_like_the_crt() {
        assert_eq!(q("--path"), "--path");
        assert_eq!(q(""), "\"\"");
        assert_eq!(q("C:\\My Games\\p"), "\"C:\\My Games\\p\"");
        assert_eq!(q("a\"b c"), "\"a\\\"b c\"");
        assert_eq!(q("dir with\\"), "\"dir with\\\\\"");
    }
}
