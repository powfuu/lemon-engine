//! System-wide barrier against Godot windows taking over the screen (Windows).
//!
//! Agent Godots launched through `$GODOT` already run on an invisible desktop (godot_proxy.rs). But
//! a Godot started any other way — an agent calling the executable by its path, an editor, a debug
//! run — opens a normal window that Windows brings to the front, cutting the user's typing or
//! minimising a fullscreen game. This watches every window shown or activated on the user's desktop:
//! a Godot window that is not the studio's own game is sent behind and the focus goes back to where
//! the user was. Only a real click of the user on that window lets it come forward.

use std::collections::HashMap;
use std::sync::atomic::{AtomicIsize, AtomicU32, Ordering};
use std::sync::Mutex;
use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, HWND};
use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::WindowsAndMessaging::*;

/// The studio's own game (it may come forward when the user plays it).
pub static STUDIO_GAME: AtomicU32 = AtomicU32::new(0);
/// Last foreground window that was not an intruding Godot: where the focus goes back to.
static LAST_GOOD: AtomicIsize = AtomicIsize::new(0);

const EVENT_SYSTEM_FOREGROUND: u32 = 0x0003;
const EVENT_OBJECT_SHOW: u32 = 0x8002;
const WINEVENT_OUTOFCONTEXT: u32 = 0x0000;
const WINEVENT_SKIPOWNPROCESS: u32 = 0x0002;

fn owner(h: HWND) -> u32 {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(h, Some(&mut pid)); }
    pid
}

/// Whether a process is a Godot executable (cached per pid).
fn is_godot(pid: u32) -> bool {
    static CACHE: Mutex<Option<HashMap<u32, bool>>> = Mutex::new(None);
    let mut g = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let map = g.get_or_insert_with(HashMap::new);
    if let Some(v) = map.get(&pid) { return *v }
    if map.len() > 512 { map.clear(); }
    let v = unsafe {
        OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok().map(|p| {
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
            let _ = CloseHandle(p);
            ok && is_godot_name(&String::from_utf16_lossy(&buf[..len as usize]))
        }).unwrap_or(false)
    };
    map.insert(pid, v);
    v
}

pub(crate) fn is_godot_name(path: &str) -> bool {
    let file = path.rsplit(['\\', '/']).next().unwrap_or(path).to_ascii_lowercase();
    file.starts_with("godot") && file.ends_with(".exe")
}

fn intruder(h: HWND) -> bool {
    let pid = owner(h);
    pid != 0 && pid != std::process::id() && pid != STUDIO_GAME.load(Ordering::SeqCst) && is_godot(pid)
}

fn user_clicking() -> bool {
    unsafe { (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0 || (GetAsyncKeyState(VK_RBUTTON.0 as i32) as u16 & 0x8000) != 0 }
}

unsafe fn send_behind(h: HWND) {
    let _ = SetWindowPos(h, Some(HWND_BOTTOM), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
}

unsafe extern "system" fn on_event(_: HWINEVENTHOOK, event: u32, h: HWND, id_object: i32, _: i32, _: u32, _: u32) {
    if h.0.is_null() || id_object != 0 { return } // OBJID_WINDOW only
    if GetAncestor(h, GA_ROOT) != h { return } // top-level windows
    match event {
        EVENT_SYSTEM_FOREGROUND => {
            if intruder(h) {
                if user_clicking() { return } // the user chose to look at it
                crate::godot_proxy::focus::give_back(LAST_GOOD.load(Ordering::SeqCst));
                send_behind(h);
            } else {
                LAST_GOOD.store(h.0 as isize, Ordering::SeqCst);
            }
        }
        EVENT_OBJECT_SHOW if intruder(h) && GetForegroundWindow() != h => send_behind(h),
        _ => {}
    }
}

/// Starts the watcher once (its own thread with a message loop, as WinEvent hooks need).
pub fn start() {
    static STARTED: std::sync::Once = std::sync::Once::new();
    STARTED.call_once(|| {
        std::thread::spawn(|| unsafe {
            LAST_GOOD.store(GetForegroundWindow().0 as isize, Ordering::SeqCst);
            let flags = WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS;
            let a = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(on_event), 0, 0, flags);
            let b = SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW, None, Some(on_event), 0, 0, flags);
            if a.is_invalid() && b.is_invalid() { return }
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn recognises_godot_executables() {
        assert!(super::is_godot_name(r"C:\x\Godot_v4.6.3-stable_win64.exe"));
        assert!(super::is_godot_name(r"C:\x\godot_v4.6.3-stable_win64_console.exe"));
        assert!(super::is_godot_name("godot.exe"));
        assert!(!super::is_godot_name(r"C:\x\team-lemon-motor.exe"));
        assert!(!super::is_godot_name(r"C:\godot\League of Legends.exe"));
    }
}
