/// <reference lib="webworker" />
// Runs sprite-sheet analysis off the main thread: big sheets (millions of pixels) never freeze the UI.
import { layoutSprites } from "./spriteFrames";

self.onmessage = (e: MessageEvent<{ id: number; bitmap: ImageBitmap }>) => {
  const { id, bitmap } = e.data;
  const { width: w, height: h } = bitmap;
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const d = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (d[i * 4 + 3]! > 8) mask[i] = 1;
  (self as unknown as Worker).postMessage({ id, rows: layoutSprites(mask, w, h).rows });
};
