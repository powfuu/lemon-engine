import { test } from "node:test";
import assert from "node:assert/strict";
import { fit, zoomAt } from "./zoom.ts";

// lemon-viewer-AC-1
test("fit shows the whole image centred, never upscaling small images past 100%", () => {
  const big = fit({ w: 1000, h: 800 }, { w: 2222, h: 3333 }, 20);
  assert.ok(big.scale < 1);
  assert.ok(2222 * big.scale <= 960 + 0.5 && 3333 * big.scale <= 760 + 0.5, "fits inside minus padding");
  assert.ok(Math.abs(big.x - (1000 - 2222 * big.scale) / 2) < 0.5, "centred");
  const small = fit({ w: 1000, h: 800 }, { w: 64, h: 32 }, 20);
  assert.equal(small.scale, 1);
});

// lemon-viewer-AC-1
test("zoomAt keeps the point under the cursor fixed and clamps the scale", () => {
  const v = { scale: 0.5, x: 100, y: 50 };
  const z = zoomAt(v, 2, { x: 300, y: 250 });
  assert.equal(z.scale, 1);
  // image point under the cursor before and after is the same
  const before = { x: (300 - v.x) / v.scale, y: (250 - v.y) / v.scale };
  const after = { x: (300 - z.x) / z.scale, y: (250 - z.y) / z.scale };
  assert.deepEqual(after, before);
  assert.equal(zoomAt({ scale: 30, x: 0, y: 0 }, 4, { x: 0, y: 0 }).scale, 32);
  assert.equal(zoomAt({ scale: 0.03, x: 0, y: 0 }, 0.1, { x: 0, y: 0 }).scale, 0.02);
});
