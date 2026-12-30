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

unsafe extern "system" fn hide_each(h: HWND, data: LPARAM) -> BOOL {
    let mut pid = 0u32;
    GetWindowThreadProcessId(h, Some(&mut pid));
    if pid == data.0 as u32 && IsWindowVisible(h).as_bool() {
        let _ = ShowWindow(h, SW_HIDE);
    }
    BOOL(1)
}

/// Hides every visible top-level window of the process (Godot's boot frame, as soon as it shows).
pub fn hide_visible_of(pid: u32) {
    unsafe {
        let _ = EnumWindows(Some(hide_each), LPARAM(pid as isize));
    }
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

/// Last placement applied (window, rect, visible). Re-applying an identical placement every
/// second (styles + HWND_TOP + SWP_FRAMECHANGED) repainted the game and fought other windows
/// for z-order, which showed as constant flicker whenever something sat in front of it.
type Rect = (i32, i32, i32, i32);
static LAST: std::sync::Mutex<Option<(isize, Rect, bool, Vec<Rect>)>> = std::sync::Mutex::new(None);

/// Godot moves or resizes its own window after being placed (DPI change on another monitor, the
/// game changing its window, the bridge's borderless toggle) and nothing in the UI changes to send
/// new bounds: the game then sat off its black box, over the pause/camera/video buttons. Every
/// 250 ms, put a drifted window back (and clip it if Godot refuses to shrink below its minimum).
fn watchdog() {
    static STARTED: std::sync::Once = std::sync::Once::new();
    STARTED.call_once(|| {
        std::thread::spawn(|| loop {
            std::thread::sleep(std::time::Duration::from_millis(250));
            let Some((raw, r, visible, holes)) = LAST.lock().unwrap().clone() else { continue };
            if !visible { continue }
            unsafe {
                let h = hwnd(raw);
                if !IsWindow(Some(h)).as_bool() { continue }
                let want = (r.0, r.1, r.2.max(1), r.3.max(1));
                let mut a = windows::Win32::Foundation::RECT::default();
                let _ = GetWindowRect(h, &mut a);
                if (a.left, a.top, a.right - a.left, a.bottom - a.top) == want { continue }
                let _ = SetWindowPos(h, None, want.0, want.1, want.2, want.3, SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER);
                clip(h, want, &holes);
            }
        });
    });
}

/// If the window ended up bigger than its box (a minimum size Godot enforces), cut it to the box.
unsafe fn clip(h: HWND, want: Rect, holes: &[Rect]) {
    let mut a = windows::Win32::Foundation::RECT::default();
    let _ = GetWindowRect(h, &mut a);
    let (w, hh) = (a.right - a.left, a.bottom - a.top);
    if w > want.2 || hh > want.3 {
        let mut all = holes.to_vec();
        if w > want.2 { all.push((want.2, 0, w - want.2, hh)); }
        if hh > want.3 { all.push((0, want.3, w, hh - want.3)); }
        set_holes(h, (w, hh), &all);
    }
}

/// Cuts `holes` (client px, relative to the window) out of the game window, or clears the cut.
unsafe fn set_holes(h: HWND, size: (i32, i32), holes: &[Rect]) {
    use windows::Win32::Graphics::Gdi::*;
    if holes.is_empty() {
        let _ = SetWindowRgn(h, None, true);
        return;
    }
    let rgn = CreateRectRgn(0, 0, size.0, size.1);
    for r in holes {
        let hole = CreateRectRgn(r.0, r.1, r.0 + r.2, r.1 + r.3);
        let _ = CombineRgn(Some(rgn), Some(rgn), Some(hole), RGN_DIFF);
        let _ = DeleteObject(hole.into());
    }
    // The window owns the region from here on (do not delete it).
    let _ = SetWindowRgn(h, Some(rgn), true);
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
pub fn place(cache: &mut Option<isize>, pid: Option<u32>, parent: isize, r: Rect, visible: bool, holes: &[Rect]) -> Result<bool, String> {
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
        let raw = cache.unwrap();
        let h = hwnd(raw);
        let mut last = LAST.lock().unwrap();
        let first = last.as_ref().map_or(true, |(w, ..)| *w != raw);
        let state = (raw, r, visible, holes.to_vec());
        let want = (r.0, r.1, r.2.max(1), r.3.max(1));
        // Godot moves/restyles its own window after we placed it (borderless toggle in the bridge,
        // `--position` relative to the multi-monitor origin, DPI changes). Check what Windows
        // actually has, not only what we last asked for, or the game stays off the panel for good.
        let mut actual = windows::Win32::Foundation::RECT::default();
        let _ = GetWindowRect(h, &mut actual);
        let drifted = visible && (actual.left, actual.top, actual.right - actual.left, actual.bottom - actual.top) != want;
        let style = GetWindowLongPtrW(h, GWL_STYLE) as u32;
        let restyled = style & (WS_CAPTION.0 | WS_THICKFRAME.0 | WS_CHILD.0) != 0
            || GetWindowLongPtrW(h, GWLP_HWNDPARENT) != parent;
        // Same window, same place, same visibility (and Windows agrees): nothing to do.
        if !first && !drifted && !restyled && last.as_ref() == Some(&state) && IsWindowVisible(h).as_bool() == visible {
            return Ok(true);
        }
        let holes_changed = first || drifted || restyled || last.as_ref().map_or(true, |l| l.3 != holes || l.1.2 != r.2 || l.1.3 != r.3);
        if first || restyled {
            overlay(h, hwnd(parent));
        }
        if !visible {
            let _ = ShowWindow(h, SW_HIDE);
            *last = Some(state);
            return Ok(true);
        }
        // An owned popup always stays above its owner: only set its place the first time. Right
        // above the studio, never HWND_TOP: that lifted the game over whatever app the user was in.
        let flags = SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW | if first || restyled { SWP_FRAMECHANGED } else { SWP_NOZORDER };
        let owner = hwnd(parent);
        let above_owner = GetWindow(owner, GW_HWNDPREV).ok().filter(|w| !w.0.is_null() && w.0 != h.0);
        let after = if GetForegroundWindow() == owner || above_owner.is_none() { HWND_TOP } else { above_owner.unwrap() };
        SetWindowPos(h, Some(after), want.0, want.1, want.2, want.3, flags)
            .map_err(|e| e.to_string())?;
        if holes_changed {
            set_holes(h, (r.2.max(1), r.3.max(1)), holes);
        }
        clip(h, want, holes);
        *last = Some(state);
        drop(last);
        watchdog();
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
            let mut sync = |r| place(&mut cache, Some(std::process::id()), host.0 as isize, r, true, &[]).unwrap();
            assert!(sync((20, 30, 320, 180)));
            assert!(sync((25, 45, 480, 270)));
            let mut rect = RECT::default();
            GetWindowRect(game, &mut rect).unwrap();
            assert_eq!((rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top), (25, 45, 480, 270));
            DestroyWindow(host).unwrap();
        }
    }
}
