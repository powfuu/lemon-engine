//! macOS "Integrado": the game runs with `--embedded --remote-debug tcp://127.0.0.1:PORT` (as the
//! Godot editor's own Game tab does). It connects back to us, publishes its CAContext id, and we
//! show that context with a CALayerHost layer added on top of the webview's layer. Layers don't
//! take part in hit-testing, so clicks still reach the HTML overlay, which forwards input over the
//! UDP bridge.

use super::variant::{self, Action, V};
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject};
use objc2::{class, msg_send};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, WebviewWindow};

#[repr(C)]
#[derive(Clone, Copy)]
struct CGPoint { x: f64, y: f64 }
unsafe impl objc2::Encode for CGPoint {
    const ENCODING: objc2::Encoding = objc2::Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
}

#[repr(C)]
#[derive(Clone, Copy)]
struct CGRect { x: f64, y: f64, w: f64, h: f64 }
unsafe impl objc2::Encode for CGRect {
    const ENCODING: objc2::Encoding = objc2::Encoding::Struct("CGRect", &[
        objc2::Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]),
        objc2::Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]),
    ]);
}

/// Raw CALayerHost pointer; only touched on the main thread.
/// (container placed over the viewport, CALayerHost showing the game inside it)
struct Layer(Retained<AnyObject>, Retained<AnyObject>);
unsafe impl Send for Layer {}

#[derive(Default)]
struct Shared {
    stream: Option<TcpStream>,
    thread: i64,
    /// Last frame in webview points (x, y, w, h), visibility and the game's render size.
    frame: Option<((f64, f64, f64, f64), bool, (i32, i32))>,
    layer: Option<Layer>,
    /// Host window scale factor (1.0 on regular screens, 2.0 on Retina).
    scale: f64,
    /// Set by stop(): a replaced game must not trigger the "no picture" fallback of the next one.
    stopped: bool,
}

/// Cloning shares the same `shared` state (Arc): callers clone it to release the `GodotNative`
/// lock before placing the game, so a slow/dying game socket can never stall the lock the
/// restart path (`stop`/`run`) needs — which froze the whole app.
#[derive(Clone)]
pub struct Host {
    shared: Arc<Mutex<Shared>>,
    win: WebviewWindow,
}

/// Cap the resolution the embedded game renders at. The host presents our layer, so rendering at the
/// full Retina device resolution (e.g. a 1920×1080 panel on a 2× screen = a 3840×2160 buffer, ×4 for
/// MSAA) just pegs the GPU and starves the compositor — the whole studio then "freezes". A preview
/// does not need that: render at logical resolution and let the layer upscale (a touch softer, never
/// stalled). 1.0 keeps it cheap; raise toward the device scale if a crisper preview is wanted.
fn render_scale(device_scale: f64) -> f64 {
    device_scale.min(1.0)
}

impl Host {
    /// Listens on a free local port; returns the host and the port to pass to `--remote-debug`.
    pub fn start(win: &WebviewWindow, scale: f64) -> Result<(Host, u16), String> {
        let l = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        eprintln!("[lemon-embed] escuchando depurador en {:?}", l.local_addr());
        let port = l.local_addr().map_err(|e| e.to_string())?.port();
        let shared = Arc::new(Mutex::new(Shared { thread: 1, scale: render_scale(scale), ..Default::default() }));
        let (s2, w2) = (shared.clone(), win.clone());
        std::thread::spawn(move || {
            let Ok((stream, _)) = l.accept() else { return };
            eprintln!("[lemon-embed] Godot conectado");
            let _ = stream.set_nodelay(true);
            s2.lock().unwrap().stream = stream.try_clone().ok();
            let scale = s2.lock().unwrap().scale;
            send(&s2, "embed:ds_state", vec![variant::ds_state(scale as f32)]);
            // Copy first: in `if let … = lock().frame { send() }` the guard lives through the whole
            // block and send() takes the same lock. That deadlocked this thread, and then the UI
            // thread in place()/apply(): the whole app froze on Play.
            let frame = s2.lock().unwrap().frame;
            if let Some((_, _, px)) = frame {
                send(&s2, "embed:window_size", vec![V::V2i(px.0, px.1)]);
            }
            read_loop(stream, &s2, &w2);
        });
        let (watch, win_watch) = (shared.clone(), win.clone());
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(15));
            let no_picture = { let s = watch.lock().unwrap(); s.layer.is_none() && !s.stopped };
            if no_picture {
                eprintln!("[lemon-embed] sin imagen; el juego pasa a su propia ventana");
                let _ = win_watch.emit("lemon-embed", false);
            }
        });
        Ok((Host { shared, win: win.clone() }, port))
    }

    /// Moves/resizes the game inside the viewport and tells it its pixel size.
    pub fn place(&self, frame: (f64, f64, f64, f64), visible: bool, scale: f64) {
        let scale = render_scale(scale);
        let px = ((frame.2 * scale).round().max(1.0) as i32, (frame.3 * scale).round().max(1.0) as i32);
        let resized = {
            let mut s = self.shared.lock().unwrap();
            if s.scale == scale && s.frame == Some((frame, visible, px)) && s.layer.is_some() { return; }
            if s.scale != scale {
                s.scale = scale;
                drop(s);
                send(&self.shared, "embed:ds_state", vec![variant::ds_state(scale as f32)]);
                s = self.shared.lock().unwrap();
            }
            let resized = s.frame.map(|f| f.2) != Some(px);
            s.frame = Some((frame, visible, px));
            resized
        };
        if resized { send(&self.shared, "embed:window_size", vec![V::V2i(px.0, px.1)]) }
        apply(&self.shared, &self.win);
    }

    pub fn stop(&self) {
        self.shared.lock().unwrap().stopped = true;
        let shared = self.shared.clone();
        let _ = self.win.run_on_main_thread(move || {
            if let Some(Layer(l, _)) = shared.lock().unwrap().layer.take() {
                unsafe { let _: () = msg_send![&*l, removeFromSuperlayer]; }
            }
        });
        if let Some(s) = self.shared.lock().unwrap().stream.take() { let _ = s.shutdown(std::net::Shutdown::Both); }
    }
}

/// Writes one message without holding the state lock (a slow game must never block the UI thread).
fn send(shared: &Arc<Mutex<Shared>>, name: &str, data: Vec<V>) {
    let (stream, thread) = {
        let s = shared.lock().unwrap();
        (s.stream.as_ref().and_then(|t| t.try_clone().ok()), s.thread)
    };
    if let Some(mut st) = stream {
        let _ = st.set_write_timeout(Some(std::time::Duration::from_millis(500)));
        let _ = st.write_all(&variant::frame(name, thread, data));
    }
}

fn read_loop(mut stream: TcpStream, shared: &Arc<Mutex<Shared>>, win: &WebviewWindow) {
    let mut len = [0u8; 4];
    while stream.read_exact(&mut len).is_ok() {
        let n = u32::from_le_bytes(len) as usize;
        if n > 64 << 20 { return }
        let mut body = vec![0u8; n];
        if stream.read_exact(&mut body).is_err() { return }
        let Some((name, thread, data)) = variant::parse_message(&body) else {
            eprintln!("[lemon-embed] mensaje no decodificado ({n} bytes)");
            continue;
        };
        if name.starts_with("game_view") || name.starts_with("embed") {
            eprintln!("[lemon-embed] <- {name}");
        }
        match variant::action(&name, &data) {
            Action::Context(id) => {
                shared.lock().unwrap().thread = thread;
                let (s2, w2) = (shared.clone(), win.clone());
                let _ = win.run_on_main_thread(move || unsafe { attach(&s2, &w2, id) });
                // Real screen scale first (the game assumes Retina 2× otherwise → half size on 1× screens).
                let scale = shared.lock().unwrap().scale;
                send(shared, "embed:ds_state", vec![variant::ds_state(scale as f32)]);
                // Copy first: send() takes the same lock (holding it here deadlocked the editor).
                let frame = shared.lock().unwrap().frame;
                if let Some((_, _, px)) = frame {
                    send(shared, "embed:window_size", vec![V::V2i(px.0, px.1)]);
                }
            }
            Action::Continue => send(shared, "continue", vec![]),
            Action::Ignore => {}
        }
    }
}

/// Creates the CALayerHost for `id` on the webview's layer (main thread).
unsafe fn attach(shared: &Arc<Mutex<Shared>>, win: &WebviewWindow, id: u32) {
    let Some(cls) = AnyClass::get(c"CALayerHost") else { eprintln!("[lemon-embed] CALayerHost no disponible"); return };
    let (s2, cls) = (shared.clone(), cls as *const AnyClass as usize);
    let _ = win.with_webview(move |wv| unsafe {
        let view = wv.inner() as *mut AnyObject;
        let _: () = msg_send![view, setWantsLayer: true];
        let root: *mut AnyObject = msg_send![view, layer];
        if root.is_null() { return }
        // Same setup as Godot's own editor (DisplayServerMacOS::embed_process_update): a zero-size
        // CALayerHost at the top-left corner, the game draws downwards from there. It lives in a
        // container over the viewport, above WebKit's own layers.
        let container: Retained<AnyObject> = msg_send![class!(CALayer), new];
        let _: () = msg_send![&*container, setZPosition: 10_000.0f64];
        let _: () = msg_send![&*container, setAnchorPoint: CGPoint { x: 0.0, y: 0.0 }];
        let host: Retained<AnyObject> = msg_send![&*(cls as *const AnyClass), new];
        let _: () = msg_send![&*host, setContextId: id];
        // No contentsScale here: the game already scales its layer for Retina (2× applied twice = half size).
        let _: () = msg_send![&*container, addSublayer: &*host];
        let _: () = msg_send![root, addSublayer: &*container];
        eprintln!("[lemon-embed] capa del juego añadida (context {id})");
        let mut s = s2.lock().unwrap();
        if let Some(Layer(old, _)) = s.layer.replace(Layer(container, host)) { let _: () = msg_send![&*old, removeFromSuperlayer]; }
    });
    apply(shared, win);
}

/// Applies the stored frame/visibility to the layer (dispatched to the main thread).
fn apply(shared: &Arc<Mutex<Shared>>, win: &WebviewWindow) {
    let s2 = shared.clone();
    let _ = win.with_webview(move |wv| unsafe {
        let s = s2.lock().unwrap();
        let (Some(Layer(l, host)), Some(((x, y, w, h), visible, _))) = (s.layer.as_ref(), s.frame) else { return };
        let view = wv.inner() as *mut AnyObject;
        let root: *mut AnyObject = msg_send![view, layer];
        // WebKit replaces its root layer (reloads, tab switches, resizes). If we don't put the
        // container back on the current root — and the game host back in the container — the panel
        // stays black even though both layers still exist. Re-adding an existing sublayer is a no-op.
        if !root.is_null() {
            let _: () = msg_send![root, addSublayer: &**l];
        }
        let _: () = msg_send![&**l, addSublayer: &**host];
        let flipped: bool = if root.is_null() { true } else { msg_send![root, isGeometryFlipped] };
        let vb: CGRect = msg_send![view, bounds];
        let fy = if flipped { y } else { vb.h - y - h };
        let _: () = msg_send![class!(CATransaction), begin];
        let _: () = msg_send![class!(CATransaction), setDisableActions: true];
        let _: () = msg_send![&**l, setFrame: CGRect { x, y: fy, w, h }];
        // Undo the webview's flipped geometry inside the container so the host behaves exactly as in
        // Godot's (unflipped) editor view: its position is the game's top-left corner.
        let _: () = msg_send![&**l, setGeometryFlipped: flipped];
        let _: () = msg_send![&**host, setPosition: CGPoint { x: 0.0, y: h }];
        let _: () = msg_send![&**l, setHidden: !visible];
        let _: () = msg_send![class!(CATransaction), commit];
    });
}
