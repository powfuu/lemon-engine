//! Game video capture: the Godot bridge saves frames while recording; on stop they become a looping
//! GIF (plays anywhere, pastes into Discord/Slack/Finder) that is copied to the clipboard as a file.

use crate::godot::native::{self, GodotNative};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;

pub const FPS: u16 = 15;
const MAX_W: u32 = 960;

#[derive(Default)]
pub struct Recording(Mutex<Option<(PathBuf, Instant)>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recorded {
    pub path: String,
    pub frames: usize,
    pub seconds: f64,
    pub bytes: u64,
}

/// Frame PNGs (f00000.png, f00001.png, …) in order.
fn frames(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|r| r.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "png")).collect())
        .unwrap_or_default();
    v.sort();
    v
}

/// Decodes one PNG as RGBA8.
fn read_rgba(p: &Path) -> Result<(u16, u16, Vec<u8>), String> {
    let mut dec = png::Decoder::new(std::fs::File::open(p).map_err(|e| e.to_string())?);
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut r = dec.read_info().map_err(|e| e.to_string())?;
    let mut buf = vec![0; r.output_buffer_size()];
    let info = r.next_frame(&mut buf).map_err(|e| e.to_string())?;
    buf.truncate(info.buffer_size());
    let rgba = match info.color_type {
        png::ColorType::Rgba => buf,
        png::ColorType::Rgb => buf.chunks(3).flat_map(|c| [c[0], c[1], c[2], 255]).collect(),
        png::ColorType::GrayscaleAlpha => buf.chunks(2).flat_map(|c| [c[0], c[0], c[0], c[1]]).collect(),
        png::ColorType::Grayscale => buf.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::Indexed => return Err("PNG indexado no esperado".into()),
    };
    Ok((info.width as u16, info.height as u16, rgba))
}

/// Encodes the frames as a looping GIF at `fps`. Frames with another size than the first are skipped.
pub fn encode_gif(frames: &[PathBuf], fps: u16, out: &Path) -> Result<usize, String> {
    let first = frames.first().ok_or("No se grabó ningún fotograma")?;
    let (w, h, _) = read_rgba(first)?;
    let mut enc = gif::Encoder::new(std::fs::File::create(out).map_err(|e| e.to_string())?, w, h, &[]).map_err(|e| e.to_string())?;
    enc.set_repeat(gif::Repeat::Infinite).map_err(|e| e.to_string())?;
    let delay = (100 / fps.max(1)).max(2); // hundredths of a second
    let mut n = 0;
    for p in frames {
        let (fw, fh, mut rgba) = read_rgba(p)?;
        if (fw, fh) != (w, h) {
            continue;
        }
        let mut f = gif::Frame::from_rgba_speed(w, h, &mut rgba, 10);
        f.delay = delay;
        enc.write_frame(&f).map_err(|e| e.to_string())?;
        n += 1;
    }
    Ok(n)
}

fn copy_file_to_clipboard(path: &Path) -> Result<(), String> {
    let p = path.to_string_lossy().replace('"', "");
    #[cfg(target_os = "macos")]
    let out = crate::process::command("osascript").args(["-e", &format!("set the clipboard to (POSIX file \"{p}\")")]).output();
    #[cfg(windows)]
    let out = crate::process::command("powershell").args(["-NoProfile", "-Command", &format!("Set-Clipboard -Path '{}'", p.replace('\'', "''"))]).output();
    #[cfg(not(any(target_os = "macos", windows)))]
    let out: std::io::Result<std::process::Output> = Err(std::io::Error::other("no soportado"));
    match out {
        Ok(o) if o.status.success() => Ok(()),
        Ok(o) => Err(String::from_utf8_lossy(&o.stderr).trim().to_string()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn godot_record_start(rec: State<Recording>, godot: State<GodotNative>) -> Result<(), String> {
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("lemon-rec-{stamp}"));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    native::send(&godot, &serde_json::json!({ "cmd": "record", "on": true, "dir": dir.to_string_lossy(), "fps": FPS, "max_w": MAX_W }))?;
    *rec.0.lock().unwrap() = Some((dir, Instant::now()));
    Ok(())
}

/// Stops, builds the GIF and copies it to the clipboard. The GIF stays in the temp folder (the paste needs it).
#[tauri::command]
pub async fn godot_record_stop(rec: State<'_, Recording>, godot: State<'_, GodotNative>) -> Result<Recorded, String> {
    let (dir, started) = rec.0.lock().unwrap().take().ok_or("No se está grabando")?;
    let _ = native::send(&godot, &serde_json::json!({ "cmd": "record", "on": false }));
    tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(Duration::from_millis(300)); // last frame being written
        let list = frames(&dir);
        let out = dir.with_file_name(format!("{}.gif", dir.file_name().unwrap().to_string_lossy().replace("lemon-rec", "Lemon-grabacion")));
        let result = encode_gif(&list, FPS, &out);
        let _ = std::fs::remove_dir_all(&dir);
        let n = result?;
        copy_file_to_clipboard(&out)?;
        Ok(Recorded {
            path: out.to_string_lossy().into(),
            frames: n,
            seconds: started.elapsed().as_secs_f64(),
            bytes: std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_png(p: &Path, w: u32, h: u32, rgb: [u8; 3]) {
        let f = std::fs::File::create(p).unwrap();
        let mut e = png::Encoder::new(f, w, h);
        e.set_color(png::ColorType::Rgba);
        e.set_depth(png::BitDepth::Eight);
        let data: Vec<u8> = (0..w * h).flat_map(|_| [rgb[0], rgb[1], rgb[2], 255]).collect();
        e.write_header().unwrap().write_image_data(&data).unwrap();
    }

    // lemon-record-AC-1
    #[test]
    fn frames_become_a_looping_gif_in_order() {
        let d = std::env::temp_dir().join(format!("lemon-rec-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        write_png(&d.join("f00001.png"), 8, 4, [0, 255, 0]);
        write_png(&d.join("f00000.png"), 8, 4, [255, 0, 0]);
        write_png(&d.join("f00002.png"), 6, 6, [0, 0, 255]); // other size: skipped
        let list = frames(&d);
        assert!(list[0].ends_with("f00000.png"));
        let out = d.join("out.gif");
        assert_eq!(encode_gif(&list, 15, &out).unwrap(), 2);
        let mut opts = gif::DecodeOptions::new();
        opts.set_color_output(gif::ColorOutput::RGBA);
        let mut dec = opts.read_info(std::fs::File::open(&out).unwrap()).unwrap();
        assert_eq!((dec.width(), dec.height()), (8, 4));
        let first = dec.read_next_frame().unwrap().unwrap();
        assert_eq!(first.delay, 6);
        assert_eq!(&first.buffer[..3], &[255, 0, 0], "first frame is f00000 (red)");
        assert!(dec.read_next_frame().unwrap().is_some());
        assert!(dec.read_next_frame().unwrap().is_none());
        assert!(encode_gif(&[], 15, &out).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }
}
