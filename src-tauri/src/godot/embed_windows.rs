//! Positions the Godot game window on Windows.
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM};
use windows::Win32::UI::WindowsAndMessaging::*;

struct Search {
    pid: u32,
    found: Option<isize>,
    fallback: Option<isize>,
}
unsafe extern "system" fn each(h: HWND, data: LPARAM) -> BOOL {
    let search = &mut *(data.0 as *mut Search);
    let mut pid = 0u32;
    GetWindowThreadProcessId(h, Some(&mut pid));
    if pid != search.pid { return BOOL(1); }
    let mut class = [0; 64];
    let len = GetClassNameW(h, &mut class) as usize;
    let engine = class[..len].iter().copied().eq("Engine".encode_utf16());
    let visible = IsWindowVisible(h).as_bool();
    // The game window exists before Windows marks it visible. Waiting only for
    // a visible HWND made Play miss it and give up.
    if engine {
        if visible {
            search.found = Some(h.0 as isize);
            return BOOL(0);
        }
        if search.found.is_none() { search.found = Some(h.0 as isize); }
    } else if visible && search.fallback.is_none() {
        search.fallback = Some(h.0 as isize);
    }
    BOOL(1)
}

fn find_window(pid: u32, parent: isize) -> Option<isize> {
    let mut search = Search { pid, found: None, fallback: None };
    unsafe {
        let data = LPARAM(&mut search as *mut Search as isize);
        // --wid may have already created a child, which EnumWindows skips.
        let _ = EnumChildWindows(Some(hwnd(parent)), Some(each), data);
        if search.found.is_none() {
            let _ = EnumWindows(Some(each), data);
        }
    }
    search.found.or(search.fallback)
}

fn hwnd(h: isize) -> HWND {
    HWND(h as *mut _)
}

fn overlay(child: HWND, owner: HWND) {
    unsafe {
        let mut style = GetWindowLongPtrW(child, GWL_STYLE) as u32;
        style &= !(WS_CHILD.0 | WS_CAPTION.0 | WS_THICKFRAME.0 | WS_MINIMIZEBOX.0 | WS_MAXIMIZEBOX.0 | WS_SYSMENU.0);
        style |= WS_POPUP.0 | WS_VISIBLE.0;
        SetWindowLongPtrW(child, GWL_STYLE, style as isize);
        let ex = GetWindowLongPtrW(child, GWL_EXSTYLE) as u32;
        SetWindowLongPtrW(child, GWL_EXSTYLE, (ex & !WS_EX_APPWINDOW.0 | WS_EX_TOOLWINDOW.0) as isize);
        // Owned by Lemon Studio: stays above the editor, not above every other app.
        SetWindowLongPtrW(child, GWLP_HWNDPARENT, owner.0 as isize);
    }
}

/// Non-blocking: called on every bounds update; looks the window up lazily until Godot has shown it.
pub fn place(cache: &mut Option<isize>, pid: Option<u32>, parent: isize, r: (i32, i32, i32, i32), visible: bool) -> Result<bool, String> {
    unsafe {
        if let Some(h) = *cache {
            let mut owner = 0;
            GetWindowThreadProcessId(hwnd(h), Some(&mut owner));
            if owner == 0 || Some(owner) != pid {
                *cache = None;
            }
        }
        if cache.is_none() {
            let Some(h) = pid.and_then(|pid| find_window(pid, parent)) else { return Ok(false) };
            *cache = Some(h);
        }
        let h = hwnd(cache.unwrap());
        overlay(h, hwnd(parent));
        if !visible {
            let _ = ShowWindow(h, SW_HIDE);
            return Ok(true);
        }
        SetWindowPos(h, Some(HWND_TOP), r.0, r.1, r.2.max(1), r.3.max(1), SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED)
            .map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::core::w;
    use windows::Win32::Foundation::RECT;

    #[test]
    fn cached_game_follows_host_after_detach_move_and_resize() {
        unsafe {
            let make = || CreateWindowExW(Default::default(), w!("STATIC"), w!(""),
                WS_POPUP, 10, 10, 600, 400, None, None, None, None).unwrap();
            let host = make();
            let game = make();
            let mut cache = Some(game.0 as isize);
            let mut sync = |r| place(&mut cache, Some(std::process::id()), host.0 as isize, r, true).unwrap();
            assert!(sync((20, 30, 320, 180)));
            assert!(sync((25, 45, 480, 270)));
            let mut rect = RECT::default();
            GetWindowRect(game, &mut rect).unwrap();
            assert_eq!((rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top), (25, 45, 480, 270));
            DestroyWindow(host).unwrap();
        }
    }
}
