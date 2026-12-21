import { test } from "node:test";
import assert from "node:assert/strict";
import { splitSize } from "./useResize.ts";

test("splitSize follows the pointer and stays inside the dock limits", () => {
  assert.equal(splitSize(240, 40, 1, 180, 420), 280);
  assert.equal(splitSize(420, -30, -1, 320, 720), 450);
  assert.equal(splitSize(240, 999, 1, 180, 420), 420);
  assert.equal(splitSize(220, 400, -1, 120, 520), 120);
  assert.equal(splitSize(220.4, 0, 1, 120, 520), 220);
});
