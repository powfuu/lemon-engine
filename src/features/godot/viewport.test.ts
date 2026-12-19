import { test } from "node:test";
import assert from "node:assert/strict";
import { RESOLUTIONS, command, fitRect } from "./viewport.ts";

// lemon-game-studio-AC-1
test("fitRect letterboxes the game resolution inside the viewport", () => {
  assert.deepEqual(fitRect({ w: 1000, h: 1000 }, { w: 1920, h: 1080 }, "fit"), { x: 0, y: 219, w: 1000, h: 563 });
  assert.deepEqual(fitRect({ w: 1000, h: 800 }, { w: 320, h: 180 }, 2), { x: 180, y: 220, w: 640, h: 360 });
  // 1x larger than the viewport is clamped to fit
  assert.deepEqual(fitRect({ w: 400, h: 300 }, { w: 1280, h: 720 }, 1), { x: 0, y: 38, w: 400, h: 225 });
  assert.deepEqual(fitRect({ w: 500, h: 500 }, null, "fit"), { x: 0, y: 0, w: 500, h: 500 });
  assert.ok(RESOLUTIONS.some((r) => r.id === "mobile" && r.h > r.w));
});

// lemon-game-studio-AC-2
test("bridge commands are serialised as {cmd, ...args}", () => {
  assert.deepEqual(command("pause", { on: true }), { cmd: "pause", on: true });
  assert.deepEqual(command("step"), { cmd: "step" });
  assert.deepEqual(command("screenshot", { path: "screenshots/a.png" }), { cmd: "screenshot", path: "screenshots/a.png" });
});
