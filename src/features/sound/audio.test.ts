import { test } from "node:test";
import assert from "node:assert/strict";
import { trimSamples, fadeSamples, concatSamples, gainSamples, encodeWav } from "./audio.ts";

const ramp = (n: number) => Float32Array.from({ length: n }, (_, i) => (i + 1) / n);

// sound-generator-tab-AC-4
test("trimSamples returns exactly the [from,to) seconds window", () => {
  const s = ramp(100); // 100 samples
  const rate = 10; // 10 s total
  const out = trimSamples(s, rate, 2, 5); // samples [20,50)
  assert.equal(out.length, 30);
  assert.equal(out[0], s[20]);
  assert.equal(out[out.length - 1], s[49]);
});

// sound-generator-tab-AC-4
test("trimSamples clamps out-of-range bounds", () => {
  const s = ramp(50);
  assert.equal(trimSamples(s, 10, -1, 100).length, 50);
  assert.equal(trimSamples(s, 10, 3, 3).length, 0);
});

// sound-generator-tab-AC-4
test("encodeWav writes a valid mono PCM16 RIFF/WAVE header", () => {
  const rate = 8000;
  const s = ramp(16);
  const buf = encodeWav(s, rate);
  assert.equal(buf.byteLength, 44 + s.length * 2);
  const u = new Uint8Array(buf);
  const tag = (o: number) => String.fromCharCode(u[o]!, u[o + 1]!, u[o + 2]!, u[o + 3]!);
  const dv = new DataView(buf);
  assert.equal(tag(0), "RIFF");
  assert.equal(dv.getUint32(4, true), 36 + s.length * 2, "RIFF chunk size");
  assert.equal(tag(8), "WAVE");
  assert.equal(tag(12), "fmt ");
  assert.equal(dv.getUint16(20, true), 1, "PCM format");
  assert.equal(dv.getUint16(22, true), 1, "mono");
  assert.equal(dv.getUint32(24, true), rate, "sample rate");
  assert.equal(dv.getUint16(34, true), 16, "bits per sample");
  assert.equal(tag(36), "data");
  assert.equal(dv.getUint32(40, true), s.length * 2, "data chunk size");
});

// sound-generator-tab-AC-5
test("fadeSamples ramps the head from ~0 and keeps length", () => {
  const s = new Float32Array(100).fill(1);
  const out = fadeSamples(s, 100, 0.1, 0.1); // 10-sample fades
  assert.equal(out.length, 100);
  assert.ok(Math.abs(out[0]!) < 1e-6, "first sample ~0");
  assert.ok(out[5]! > 0 && out[5]! < 1, "mid of fade-in is partial");
  assert.equal(out[50], 1, "middle untouched");
  assert.ok(out[99]! < 1e-2, "tail faded out");
});

// sound-generator-tab-AC-5
test("concatSamples joins parts in order", () => {
  const a = Float32Array.from([1, 2]);
  const b = Float32Array.from([3, 4, 5]);
  assert.deepEqual([...concatSamples([a, b])], [1, 2, 3, 4, 5]);
  assert.equal(concatSamples([]).length, 0);
});

// sound-generator-tab-AC-5
test("gainSamples scales amplitude", () => {
  assert.deepEqual([...gainSamples(Float32Array.from([0.5, -0.5]), 2)], [1, -1]);
});
