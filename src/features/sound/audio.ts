/** Pure audio-sample helpers for the deterministic editor (trim/fade/concat/gain + WAV encode).
 *  No AudioContext here so the logic is unit-testable under node. Decoding a file to samples
 *  happens in the browser (WaveEditor) with AudioContext; everything else is pure math. */

const clampIndex = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(n)));

/** Samples of the `[from, to)` seconds window. Bounds are clamped; `from >= to` gives an empty array. */
export function trimSamples(samples: Float32Array, rate: number, from: number, to: number): Float32Array {
  const a = clampIndex(from * rate, samples.length);
  const b = clampIndex(to * rate, samples.length);
  return b > a ? samples.slice(a, b) : new Float32Array(0);
}

/** Linear fade-in over `inSec` and fade-out over `outSec`. Returns a new array of the same length. */
export function fadeSamples(samples: Float32Array, rate: number, inSec: number, outSec: number): Float32Array {
  const out = samples.slice();
  const nIn = Math.min(Math.round(inSec * rate), out.length);
  const nOut = Math.min(Math.round(outSec * rate), out.length);
  for (let i = 0; i < nIn; i++) out[i]! *= i / nIn;
  for (let i = 0; i < nOut; i++) out[out.length - 1 - i]! *= i / nOut;
  return out;
}

/** Concatenate sample buffers in order. */
export function concatSamples(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Float32Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Scale amplitude by `g`. */
export function gainSamples(samples: Float32Array, g: number): Float32Array {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i]! * g;
  return out;
}

/** Mono 16-bit PCM WAV. */
export function encodeWav(samples: Float32Array, rate: number): ArrayBuffer {
  const bytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const dv = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF");
  dv.setUint32(4, 36 + bytes, true);
  str(8, "WAVE");
  str(12, "fmt ");
  dv.setUint32(16, 16, true); // PCM fmt chunk size
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, 1, true); // mono
  dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true); // byte rate
  dv.setUint16(32, 2, true); // block align
  dv.setUint16(34, 16, true); // bits per sample
  str(36, "data");
  dv.setUint32(40, bytes, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]!));
    dv.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return buf;
}
