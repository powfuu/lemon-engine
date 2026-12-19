//! Windows: re-parent the Godot window into the app window (spike, compiled only on Windows).
use std::sync::atomic::{AtomicU32, Ordering};
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM};
use windows::Win32::UI::WindowsAndMessaging::*;

static WANT_PID: AtomicU32 = AtomicU32::new(0);
static FOUND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

unsafe extern "system" fn each(h: HWND, _: LPARAM) -> BOOL {
    let mut pid = 0u32;
    GetWindowThreadProcessId(h, Some(&mut pid));
    if pid == WANT_PID.load(Ordering::Relaxed) && IsWindowVisible(h).as_bool() {
        FOUND.store(h.0 as isize, Ordering::Relaxed);
        return BOOL(0);
    }
    BOOL(1)
}

fn find_window(pid: u32) -> Option<isize> {
    WANT_PID.store(pid, Ordering::Relaxed);
    FOUND.store(0, Ordering::Relaxed);
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(0));
    }
    match FOUND.load(Ordering::Relaxed) {
        0 => None,
        h => Some(h),
    }
}

fn hwnd(h: isize) -> HWND {
    HWND(h as *mut _)
}

fn attach(child: isize, parent: isize) {
    unsafe {
        let c = hwnd(child);
        let mut style = GetWindowLongPtrW(c, GWL_STYLE) as u32;
        style &= !(WS_POPUP.0 | WS_CAPTION.0 | WS_THICKFRAME.0 | WS_MINIMIZEBOX.0 | WS_MAXIMIZEBOX.0 | WS_SYSMENU.0);
        style |= WS_CHILD.0 | WS_VISIBLE.0;
        SetWindowLongPtrW(c, GWL_STYLE, style as isize);
        let _ = SetParent(c, Some(hwnd(parent)));
    }
}

/// Non-blocking: called on every bounds update; looks the window up lazily until Godot has shown it.
pub fn place(cache: &mut Option<isize>, pid: Option<u32>, parent: isize, r: (i32, i32, i32, i32), visible: bool) {
    unsafe {
        if let Some(h) = *cache {
            if !IsWindow(Some(hwnd(h))).as_bool() {
                *cache = None;
            }
        }
        if cache.is_none() {
            let Some(pid) = pid else { return };
            let Some(h) = find_window(pid) else { return };
            attach(h, parent);
            *cache = Some(h);
        }
        let h = hwnd(cache.unwrap());
        if !visible {
            let _ = ShowWindow(h, SW_HIDE);
            return;
        }
        let _ = SetWindowPos(h, Some(HWND_TOP), r.0, r.1, r.2, r.3, SWP_NOACTIVATE | SWP_SHOWWINDOW);
    }
}
