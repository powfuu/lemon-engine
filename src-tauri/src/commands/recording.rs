//! Game video capture: the Godot bridge saves frames while recording; on stop they become a looping
//! H.264 MP4 (40 fps, 1280 × 720; pastes into Discord/Slack/Finder) copied to the clipboard as a file.

use crate::godot::native::{self, GodotNative};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;

pub const FPS: u16 = 40;
const MAX_W: u32 = 1280;

struct Job {
    dir: PathBuf,
    started: Instant,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    worker: std::thread::JoinHandle<Result<Mp4Encoder, String>>,
    web_index: Option<usize>,
}

#[derive(Default)]
pub struct Recording(Mutex<Option<Job>>);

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
        .map(|r| r.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "png" || x == "rgba" || x == "rgb" || x == "jpg")).collect())
        .unwrap_or_default();
    v.sort();
    v
}

/// Decodes one frame as RGBA8: raw `fNNNNN_WxH.rgba` (written by the game's worker threads) or PNG.
fn read_rgba(p: &Path) -> Result<(u16, u16, Vec<u8>), String> {
    if p.extension().is_some_and(|x| x == "rgba") {
        let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        let (w, h) = stem.rsplit_once('_').and_then(|(_, d)| d.split_once('x')).and_then(|(w, h)| Some((w.parse::<u16>().ok()?, h.parse::<u16>().ok()?))).ok_or("Nombre de fotograma no válido")?;
        let data = std::fs::read(p).map_err(|e| e.to_string())?;
        if data.len() != w as usize * h as usize * 4 {
            return Err("Fotograma incompleto".into());
        }
        return Ok((w, h, data));
    }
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

/// Streaming H.264 encoder (OpenH264, built into the app: no ffmpeg needed): frames are encoded as
/// they arrive and the MP4 is written at the end with the real frame rate.
pub struct Mp4Encoder {
    enc: openh264::encoder::Encoder,
    w: u16,
    h: u16,
    ew: usize,
    eh: usize,
    sps: Option<Vec<u8>>,
    pps: Option<Vec<u8>>,
    last: Option<openh264::formats::YUVBuffer>,
    samples: Vec<(Vec<u8>, bool)>,
    /// High-quality tuning still to apply (after the encoder's lazy init on the first frame).
    tune: Option<u32>,
}

impl Mp4Encoder {
    pub fn new(w: u16, h: u16, fps: u32) -> Result<Self, String> {
        Self::with_quality(w, h, fps, false)
    }

    /// `hq`: offline encode (agent results): non-real-time tuning and a high bitrate, so line art
    /// and small detail stay sharp. Live recording keeps the lighter real-time settings.
    pub fn with_quality(w: u16, h: u16, fps: u32, hq: bool) -> Result<Self, String> {
        use openh264::encoder::{Encoder, EncoderConfig};
        let (ew, eh) = (w as usize & !1, h as usize & !1); // 4:2:0 needs even sizes
        let bitrate = if hq {
            ((ew * eh) as f64 * fps as f64 * 0.4).clamp(6e6, 30e6) as u32 // ≈25 Mbps at 1080p30
        } else {
            ((ew * eh) as f64 * fps as f64 * 0.18).clamp(1.5e6, 8e6) as u32 // ≈5 Mbps at 720p30
        };
        let cfg = EncoderConfig::new().set_bitrate_bps(bitrate).max_frame_rate(fps as f32).enable_skip_frame(false).set_multiple_thread_idc(if hq { 4 } else { 2 });
        let enc = Encoder::with_api_config(openh264::OpenH264API::from_source(), cfg).map_err(|e| e.to_string())?;
        Ok(Self { enc, w, h, ew, eh, sps: None, pps: None, last: None, samples: Vec::new(), tune: hq.then_some(bitrate) })
    }

    /// Encodes one RGBA frame; frames of another size are ignored.
    pub fn push(&mut self, fw: u16, fh: u16, rgba: Vec<u8>) -> Result<(), String> {
        use openh264::formats::{RgbaSliceU8, YUVBuffer};
        if (fw, fh) != (self.w, self.h) {
            return Ok(());
        }
        let (ew, eh, w) = (self.ew, self.eh, self.w as usize);
        let px = if (ew, eh) == (w, self.h as usize) { rgba } else { (0..eh).flat_map(|y| rgba[y * w * 4..y * w * 4 + ew * 4].to_vec()).collect() };
        let yuv = YUVBuffer::from_rgb_source(RgbaSliceU8::new(&px, (ew, eh)));
        self.last = Some(yuv);
        self.emit()
    }

    /// OpenH264's defaults (QP up to 42) smear line art at any bitrate. The real lever is the QP
    /// range: cap it so every frame keeps detail. Applied through the raw parameters once the
    /// encoder exists; the frame used to initialise it is dropped and the stream restarts on an IDR.
    fn apply_tune(&mut self, bitrate: u32) -> Result<(), String> {
        use openh264_sys2::{SEncParamExt, ENCODER_OPTION_SVC_ENCODE_PARAM_EXT, HIGH_COMPLEXITY, RC_QUALITY_MODE};
        let yuv = self.last.as_ref().ok_or("Sin imagen")?;
        self.enc.encode(yuv).map_err(|e| e.to_string())?; // lazy init; output discarded
        unsafe {
            let api = self.enc.raw_api();
            let mut p = SEncParamExt::default();
            let g = api.get_option(ENCODER_OPTION_SVC_ENCODE_PARAM_EXT, std::ptr::addr_of_mut!(p).cast());
            if g != 0 {
                return Ok(()); // keep defaults rather than fail the video
            }
            p.iRCMode = RC_QUALITY_MODE;
            p.iComplexityMode = HIGH_COMPLEXITY;
            p.iMinQp = 10;
            p.iMaxQp = 20;
            p.iTargetBitrate = bitrate as i32;
            p.iMaxBitrate = (bitrate as i32).saturating_mul(2);
            p.sSpatialLayers[0].iSpatialBitrate = bitrate as i32;
            p.sSpatialLayers[0].iMaxSpatialBitrate = (bitrate as i32).saturating_mul(2);
            let _ = api.set_option(ENCODER_OPTION_SVC_ENCODE_PARAM_EXT, std::ptr::addr_of_mut!(p).cast());
            api.force_intra_frame(true);
        }
        self.sps = None;
        self.pps = None;
        Ok(())
    }

    fn emit(&mut self) -> Result<(), String> {
        use openh264::encoder::FrameType;
        if let Some(b) = self.tune.take() {
            self.apply_tune(b)?;
        }
        let bs = self.enc.encode(self.last.as_ref().ok_or("Sin imagen")?).map_err(|e| e.to_string())?;
        let key = matches!(bs.frame_type(), FrameType::IDR | FrameType::I);
        let mut sample = Vec::new();
        for nal in openh264::nal_units(&bs.to_vec()) {
            let body = nal.iter().position(|&b| b == 1).map(|i| &nal[i + 1..]).unwrap_or(nal); // drop start code
            match body.first().map(|b| b & 0x1f) {
                Some(7) => self.sps = Some(body.to_vec()),
                Some(8) => self.pps = Some(body.to_vec()),
                Some(_) => {
                    sample.extend((body.len() as u32).to_be_bytes());
                    sample.extend(body);
                }
                None => {}
            }
        }
        if !sample.is_empty() {
            self.samples.push((sample, key));
        }
        Ok(())
    }

    // Fill missed capture slots using the previous YUV buffer. Re-encode rather
    // than duplicating H.264 packets, which would break inter-frame references.
    fn pad_to(&mut self, count: usize) -> Result<(), String> {
        if count > 65 * FPS as usize { return Err("Duración de vídeo fuera de rango".into()); }
        while self.last.is_some() && self.frames() < count {
            let before = self.frames();
            self.emit()?;
            if self.frames() == before { return Err("El codificador omitió un fotograma".into()); }
        }
        Ok(())
    }

    fn push_rgb(&mut self, rgb: &[u8], tick: usize) -> Result<(), String> {
        use openh264::formats::{RgbSliceU8, YUVBuffer};
        if rgb.len() != 1280 * 720 * 3 { return Err("Fotograma incompleto".into()); }
        if tick < self.frames() { return Ok(()); }
        self.pad_to(tick)?;
        let yuv = self.last.get_or_insert_with(|| YUVBuffer::new(1280, 720));
        yuv.read_rgb8(RgbSliceU8::new(rgb, (1280, 720)));
        self.emit()
    }

    pub fn frames(&self) -> usize {
        self.samples.len()
    }

    /// Writes the MP4 at `fps`. Returns frames written.
    pub fn finish(self, fps: u32, out: &Path) -> Result<usize, String> {
        let (sps, pps) = (self.sps.ok_or("No se grabó ningún fotograma")?, self.pps.ok_or("El codificador no generó PPS")?);
        let file = std::fs::File::create(out).map_err(|e| e.to_string())?;
        let brand = |s: &str| str::parse::<mp4::FourCC>(s).unwrap();
        let cfg = mp4::Mp4Config { major_brand: brand("isom"), minor_version: 512, compatible_brands: vec![brand("isom"), brand("iso2"), brand("avc1"), brand("mp41")], timescale: 1000 };
        let mut mw = mp4::Mp4Writer::write_start(std::io::BufWriter::new(file), &cfg).map_err(|e| e.to_string())?;
        mw.add_track(&mp4::TrackConfig {
            track_type: mp4::TrackType::Video,
            timescale: fps * 1000,
            language: "und".into(),
            media_conf: mp4::MediaConfig::AvcConfig(mp4::AvcConfig { width: self.ew as u16, height: self.eh as u16, seq_param_set: sps, pic_param_set: pps }),
        })
        .map_err(|e| e.to_string())?;
        for (i, (bytes, key)) in self.samples.iter().enumerate() {
            mw.write_sample(1, &mp4::Mp4Sample { start_time: i as u64 * 1000, duration: 1000, rendering_offset: 0, is_sync: *key, bytes: mp4::Bytes::copy_from_slice(bytes) })
                .map_err(|e| e.to_string())?;
        }
        mw.write_end().map_err(|e| e.to_string())?;
        Ok(self.samples.len())
    }
}

/// Encodes a list of frame files as an MP4.
pub fn encode_mp4(frames: &[PathBuf], fps: u32, out: &Path) -> Result<usize, String> {
    let (w, h, _) = frames.iter().find_map(|p| read_rgba(p).ok()).ok_or("No se grabó ningún fotograma")?;
    // Godot captures at the screen's DPI (e.g. 2352×1323): scale to at most 1920 wide, which every
    // player decodes, with an area filter so lines stay crisp instead of aliasing.
    let (tw, th) = fit_1080(w, h);
    let mut e = Mp4Encoder::with_quality(tw, th, fps, true)?;
    // PNG decoding and resizing dominate (the encoder is fast): do them on every core, a batch of
    // frames at a time (bounded memory), and feed the encoder in order.
    let workers = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(1, 12);
    let prepare = |p: &PathBuf| -> Option<Vec<u8>> {
        let (fw, fh, px) = read_rgba(p).ok()?;
        if (fw, fh) != (w, h) { return None; }
        Some(if (tw, th) == (w, h) { px } else { downscale(&px, w as usize, h as usize, tw as usize, th as usize) })
    };
    for batch in frames.chunks(workers * 2) {
        let ready: Vec<Option<Vec<u8>>> = std::thread::scope(|sc| {
            let per = batch.len().div_ceil(workers).max(1);
            let handles: Vec<_> = batch.chunks(per).map(|part| sc.spawn(move || part.iter().map(prepare).collect::<Vec<_>>())).collect();
            handles.into_iter().flat_map(|h| h.join().unwrap_or_default()).collect()
        });
        for px in ready.into_iter().flatten() {
            e.push(tw, th, px)?;
        }
    }
    e.finish(fps, out)
}

fn fit_1080(w: u16, h: u16) -> (u16, u16) {
    if w <= 1920 && h <= 1080 {
        return (w, h);
    }
    let s = (1920.0 / w as f64).min(1080.0 / h as f64);
    (((w as f64 * s) as u16).max(2), ((h as f64 * s) as u16).max(2))
}

/// Area-average resample of RGBA (each target pixel averages the source pixels it covers).
fn downscale(src: &[u8], sw: usize, sh: usize, tw: usize, th: usize) -> Vec<u8> {
    let mut out = vec![0u8; tw * th * 4];
    let (fx, fy) = (sw as f64 / tw as f64, sh as f64 / th as f64);
    for ty in 0..th {
        let (y0, y1) = ((ty as f64 * fy) as usize, (((ty + 1) as f64 * fy).ceil() as usize).min(sh).max((ty as f64 * fy) as usize + 1));
        for tx in 0..tw {
            let (x0, x1) = ((tx as f64 * fx) as usize, (((tx + 1) as f64 * fx).ceil() as usize).min(sw).max((tx as f64 * fx) as usize + 1));
            let mut acc = [0u32; 4];
            for y in y0..y1 {
                let row = y * sw * 4;
                for x in x0..x1 {
                    let i = row + x * 4;
                    for c in 0..4 { acc[c] += src[i + c] as u32; }
                }
            }
            let n = ((y1 - y0) * (x1 - x0)) as u32;
            let o = (ty * tw + tx) * 4;
            for c in 0..4 { out[o + c] = (acc[c] / n) as u8; }
        }
    }
    out
}

/// Encodes complete frames from `dir` as they appear (and deletes them) until `stop` is set and the
/// folder is drained. Keeps disk use to a few frames even for long recordings.
fn stream_encode(dir: PathBuf, stop: std::sync::Arc<std::sync::atomic::AtomicBool>, fps: u32) -> Result<Mp4Encoder, String> {
    use std::sync::atomic::Ordering;
    let mut enc: Option<Mp4Encoder> = None;
    let mut next = 0usize;
    let mut idle_since = Instant::now();
    loop {
        let list = frames(&dir);
        let mut progressed = false;
        for p in list {
            let idx: usize = p.file_stem().and_then(|s| s.to_str()).and_then(|s| s.strip_prefix('f')?.split('_').next()).and_then(|n| n.parse().ok()).unwrap_or(usize::MAX);
            if idx < next {
                let _ = std::fs::remove_file(&p);
                continue;
            }
            if idx == usize::MAX { return Err("Índice de vídeo no válido".into()); }
            if idx != next && idle_since.elapsed() < Duration::from_millis(150) {
                break; // a worker is still writing an earlier frame
            }
            if matches!(p.extension().and_then(|v| v.to_str()), Some("rgb" | "jpg")) {
                let tick = p.file_stem().and_then(|s| s.to_str()).and_then(|s| s.split_once('_'))
                    .and_then(|(_, n)| n.parse::<usize>().ok()).ok_or("Tiempo de vídeo no válido")?;
                let data = std::fs::read(&p).map_err(|e| e.to_string())?;
                let rgb = if p.extension().unwrap() == "jpg" {
                    jpeg_decoder::Decoder::new(data.as_slice()).decode().map_err(|e| e.to_string())?
                } else { data };
                if enc.is_none() { enc = Some(Mp4Encoder::new(1280, 720, fps)?); }
                enc.as_mut().unwrap().push_rgb(&rgb, tick)?;
            } else if let Ok((w, h, px)) = read_rgba(&p) {
                if enc.is_none() {
                    enc = Some(Mp4Encoder::new(w, h, fps)?);
                }
                enc.as_mut().unwrap().push(w, h, px)?;
            }
            let _ = std::fs::remove_file(&p);
            next = idx + 1;
            progressed = true;
        }
        if progressed {
            idle_since = Instant::now();
        } else if stop.load(Ordering::Relaxed) && idle_since.elapsed() > Duration::from_millis(600) {
            // Drained: skip a missing frame (dropped by the game) once if more frames are waiting.
            let rest = frames(&dir);
            if rest.is_empty() {
                break;
            }
            next += 1;
            idle_since = Instant::now();
        } else {
            std::thread::sleep(Duration::from_millis(8));
        }
    }
    enc.ok_or_else(|| "No se grabó ningún fotograma".to_string())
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

/// Web recording: the game frame produced a finished webm clip (video + its own audio). Save it and
/// copy it to the clipboard, like the native MP4 path.
#[tauri::command(async)]
pub async fn godot_web_clip(request: tauri::ipc::Request<'_>) -> Result<Recorded, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Se esperaba un vídeo".into()) };
    if bytes.is_empty() { return Err("No se grabó ningún vídeo".into()); }
    if bytes.len() > 512 * 1024 * 1024 { return Err("Grabación demasiado grande".into()); }
    let seconds = request.headers().get("x-lemon-seconds").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let out = std::env::temp_dir().join(format!("Lemon-grabacion-{stamp}.webm"));
        std::fs::write(&out, &bytes).map_err(|e| e.to_string())?;
        copy_file_to_clipboard(&out)?;
        Ok(Recorded { path: out.to_string_lossy().into(), frames: 0, seconds, bytes: bytes.len() as u64 })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn godot_record_start(rec: State<Recording>, godot: State<GodotNative>, web: bool) -> Result<(), String> {
    let mut slot = rec.0.lock().unwrap();
    if slot.is_some() { return Err("Ya hay una grabación activa".into()); }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("lemon-rec-{stamp}"));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if !web {
        native::send(&godot, &serde_json::json!({ "cmd": "record", "on": true, "dir": dir.to_string_lossy(), "fps": FPS, "max_w": MAX_W }))?;
    }
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (d2, s2) = (dir.clone(), stop.clone());
    let worker = std::thread::spawn(move || stream_encode(d2, s2, FPS as u32));
    *slot = Some(Job { dir, started: Instant::now(), stop, worker, web_index: web.then_some(0) });
    Ok(())
}

fn web_png(bytes: &[u8], max: u32) -> Result<(), String> {
    if bytes.len() > 64 * 1024 * 1024 { return Err("Captura demasiado grande".into()); }
    let decoder = png::Decoder::new(bytes).read_info().map_err(|e| e.to_string())?;
    let (w, h) = decoder.info().size();
    if w < 2 || h < 2 || w > max || h > max { return Err("Dimensiones de captura no válidas".into()); }
    Ok(())
}

#[tauri::command(async)]
pub fn godot_web_frame(rec: State<Recording>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Se esperaba un PNG".into()) };
    if bytes.len() > 5 * 1024 * 1024 { return Err("Fotograma demasiado grande".into()); }
    let mut decoder = jpeg_decoder::Decoder::new(bytes.as_slice());
    decoder.read_info().map_err(|e| e.to_string())?;
    let info = decoder.info().ok_or("JPEG no válido")?;
    if (info.width, info.height, info.pixel_format) != (1280, 720, jpeg_decoder::PixelFormat::RGB24) {
        return Err("Se esperaba un fotograma JPEG de 1280 × 720".into());
    }
    let mut slot = rec.0.lock().unwrap();
    let job = slot.as_mut().ok_or("Grabación finalizada")?;
    let index = job.web_index.as_mut().ok_or("No hay una grabación web")?;
    let elapsed = (job.started.elapsed().as_secs_f64() * FPS as f64) as usize;
    let tick = request.headers().get("x-lemon-tick").and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok()).unwrap_or(elapsed).min(elapsed);
    let temp = job.dir.join("web.part");
    std::fs::write(&temp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(temp, job.dir.join(format!("f{index:08}_{tick}.jpg"))).map_err(|e| e.to_string())?;
    *index += 1;
    Ok(())
}

#[tauri::command]
pub async fn godot_web_screenshot(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Se esperaba un PNG".into()) };
    web_png(bytes, 8192)?;
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
        let file = dir.path().join("captura.png");
        std::fs::write(&file, bytes).map_err(|e| e.to_string())?;
        super::godot::copy_image(&file)
    }).await.map_err(|e| e.to_string())?
}

/// Finish the MP4 and leave it available for pasting.
#[tauri::command]
pub async fn godot_record_stop(rec: State<'_, Recording>, godot: State<'_, GodotNative>) -> Result<Recorded, String> {
    let Job { dir, started, stop, worker, web_index } = rec.0.lock().unwrap().take().ok_or("No se está grabando")?;
    if web_index.is_none() { let _ = native::send(&godot, &serde_json::json!({ "cmd": "record", "on": false })); }
    let seconds = started.elapsed().as_secs_f64();
    tauri::async_runtime::spawn_blocking(move || {
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        let enc = worker.join().map_err(|_| "El codificador falló".to_string())?;
        let _ = std::fs::remove_dir_all(&dir);
        let mut enc = enc?;
        let fps = FPS as u32;
        enc.pad_to((seconds.min(60.0) * fps as f64).round() as usize)?;
        let out = dir.with_file_name(format!("{}.mp4", dir.file_name().unwrap().to_string_lossy().replace("lemon-rec", "Lemon-grabacion")));
        let n = enc.finish(fps, &out)?;
        copy_file_to_clipboard(&out)?;
        Ok(Recorded { path: out.to_string_lossy().into(), frames: n, seconds, bytes: std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0) })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_png_frames_become_mp4() {
        let dir = tempfile::tempdir().unwrap();
        let png = include_bytes!("../../icons/64x64.png");
        assert!(web_png(png, MAX_W).is_ok());
        assert!(web_png(png, 32).is_err());
        assert!(web_png(b"invalid", MAX_W).is_err());
        for i in 0..3 {
            std::fs::write(dir.path().join(format!("f{i:05}.png")), png).unwrap();
        }
        let out = dir.path().join("web.mp4");
        assert_eq!(encode_mp4(&frames(dir.path()), 30, &out).unwrap(), 3);
        assert!(out.metadata().unwrap().len() > 0);
    }

    #[test]
    fn recording_preserves_720p40_and_elapsed_time_after_drops() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("clip.mp4");
        let mut enc = Mp4Encoder::new(1280, 720, FPS as u32).unwrap();
        let rgb = vec![80; 1280 * 720 * 3];
        enc.push_rgb(&rgb, 0).unwrap();
        enc.push_rgb(&rgb, 3).unwrap();
        enc.pad_to(6).unwrap();
        assert_eq!(enc.finish(FPS as u32, &out).unwrap(), 6);
        let file = std::fs::File::open(out).unwrap();
        let size = file.metadata().unwrap().len();
        let reader = mp4::Mp4Reader::read_header(std::io::BufReader::new(file), size).unwrap();
        let track = reader.tracks().values().next().unwrap();
        assert_eq!((track.width(), track.height(), track.sample_count()), (1280, 720, 6));
        assert!((track.frame_rate() - 40.0).abs() < 0.1);
    }

    // lemon-record-AC-2
    #[test]
    fn raw_frames_from_background_threads_are_read_in_order() {
        let d = std::env::temp_dir().join(format!("lemon-rec-raw-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        // Godot writes "fNNNNN_WxH.rgba" (raw RGBA8), possibly out of order (worker threads).
        std::fs::write(d.join("f00001_2x1.rgba"), [0, 255, 0, 255, 0, 255, 0, 255]).unwrap();
        std::fs::write(d.join("f00000_2x1.rgba"), [255, 0, 0, 255, 255, 0, 0, 255]).unwrap();
        std::fs::write(d.join("f00002_2x1.rgba"), [1, 2, 3]).unwrap(); // truncated: skipped
        let list = frames(&d);
        assert_eq!(list.len(), 3);
        assert!(list[0].ends_with("f00000_2x1.rgba"));
        let (w, h, px) = read_rgba(&list[0]).unwrap();
        assert_eq!((w, h), (2, 1));
        assert_eq!(&px[..4], &[255, 0, 0, 255]);
        assert!(read_rgba(&list[2]).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    // lemon-record-AC-3
    #[test]
    fn frames_become_an_h264_mp4_at_the_requested_fps() {
        let d = std::env::temp_dir().join(format!("lemon-rec-mp4-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        for (i, c) in [[200u8, 30, 30], [30, 200, 30], [30, 30, 200]].iter().enumerate() {
            let px: Vec<u8> = (0..64 * 48).flat_map(|_| [c[0], c[1], c[2], 255]).collect();
            std::fs::write(d.join(format!("f{i:05}_64x48.rgba")), px).unwrap();
        }
        let out = d.join("v.mp4");
        assert_eq!(encode_mp4(&frames(&d), 30, &out).unwrap(), 3);
        let f = std::fs::File::open(&out).unwrap();
        let size = f.metadata().unwrap().len();
        let r = mp4::Mp4Reader::read_header(std::io::BufReader::new(f), size).unwrap();
        let t = r.tracks().values().next().unwrap();
        assert_eq!(t.media_type().unwrap(), mp4::MediaType::H264);
        assert_eq!((t.width(), t.height()), (64, 48));
        assert_eq!(t.sample_count(), 3);
        assert!((t.frame_rate() - 30.0).abs() < 0.5, "fps {}", t.frame_rate());
        let _ = std::fs::remove_dir_all(&d);
    }

    // lemon-record-AC-4
    #[test]
    fn streaming_encoder_handles_out_of_order_and_dropped_frames() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let d = std::env::temp_dir().join(format!("lemon-rec-stream-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let stop = std::sync::Arc::new(AtomicBool::new(false));
        let (d2, s2) = (d.clone(), stop.clone());
        let worker = std::thread::spawn(move || stream_encode(d2, s2, 30));
        let px: Vec<u8> = (0..32 * 16).flat_map(|_| [90u8, 40, 40, 255]).collect();
        // Frame 1 arrives before 0; frame 2 never arrives (dropped); 3 arrives last.
        std::fs::write(d.join("f00001_32x16.rgba"), &px).unwrap();
        std::thread::sleep(Duration::from_millis(50));
        std::fs::write(d.join("f00000_32x16.rgba"), &px).unwrap();
        std::fs::write(d.join("f00003_32x16.rgba"), &px).unwrap();
        stop.store(true, Ordering::Relaxed);
        let enc = worker.join().unwrap().unwrap();
        assert_eq!(enc.frames(), 3);
        assert!(frames(&d).is_empty(), "encoded frames are deleted as it goes");
        let out = d.join("s.mp4");
        assert_eq!(enc.finish(30, &out).unwrap(), 3);
        let _ = std::fs::remove_dir_all(&d);
    }
}
