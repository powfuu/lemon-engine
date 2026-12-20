import { decompressFrame, parseGIF } from "gifuct-js";
import type { Region } from "./spriteFrames";

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("No se pudo preparar el GIF");
  return ctx;
}

// Composite partial GIF frames before packing them into an atlas or a model preview.
export function gifSheet(url: string, preview = false) {
  const bytes = Uint8Array.from(atob(url.split(",")[1]!), (c) => c.charCodeAt(0));
  const gif = parseGIF(bytes.buffer);
  const frames = gif.frames.filter((f) => "image" in f);
  const { width: w, height: h } = gif.lsd;
  if (!w || !h || !frames.length || gif.header.signature !== "GIF") throw new Error("GIF no válido");
  const count = preview ? Math.min(4, frames.length) : frames.length;
  const scale = preview ? Math.min(1, 512 / Math.max(w, h)) : 1;
  const width = Math.ceil(w * scale), height = Math.ceil(h * scale);
  const cols = Math.min(count, Math.ceil(Math.sqrt(count * height / width)), Math.floor(8192 / width));
  const rows = Math.ceil(count / cols);
  if (!cols || height * rows > 8192 || width * height * cols * rows > 16000000 || w * h * frames.length > 64000000 || frames.length > 1000)
    throw new Error("GIF demasiado grande para convertirlo. Reduce la resolución o el número de fotogramas.");
  const output = canvas(cols * width, rows * height);
  const current = canvas(w, h);
  const patch = canvas(1, 1);
  const regions: Region[] = [];
  const delays: number[] = [];
  for (const [i, frame] of frames.entries()) {
    const d = frame.image.descriptor;
    if (!d.width || !d.height || d.left + d.width > w || d.top + d.height > h) throw new Error("Fotograma fuera de los límites del GIF");
    const f = decompressFrame(frame, gif.gct, true);
    const previous = f.disposalType === 3 ? current.getImageData(0, 0, w, h) : null;
    patch.canvas.width = d.width;
    patch.canvas.height = d.height;
    patch.putImageData(new ImageData(new Uint8ClampedArray(f.patch), d.width, d.height), 0, 0);
    current.drawImage(patch.canvas, d.left, d.top);
    const n = regions.length;
    if (i === Math.round(n * (frames.length - 1) / Math.max(1, count - 1))) {
      const x = n % cols * width, y = Math.floor(n / cols) * height;
      output.drawImage(current.canvas, x, y, width, height);
      regions.push([x, y, width, height]);
      delays.push(f.delay || 100);
    }
    if (previous) current.putImageData(previous, 0, 0);
    else if (f.disposalType === 2) current.clearRect(d.left, d.top, d.width, d.height);
  }
  const png = output.canvas.toDataURL("image/png");
  if (!png.startsWith("data:image/png;")) throw new Error("No se pudo generar la hoja de sprites");
  return { png, regions, delays };
}
