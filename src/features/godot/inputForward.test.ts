import { test } from "node:test";
import assert from "node:assert/strict";
import { godotButton, godotKey } from "./inputForward.ts";

test("maps DOM key codes to Godot key names", () => {
  assert.equal(godotKey("KeyA"), "A");
  assert.equal(godotKey("Digit3"), "3");
  assert.equal(godotKey("Space"), "Space");
  assert.equal(godotKey("ShiftLeft"), "Shift");
  assert.equal(godotKey("ArrowLeft"), "Left");
  assert.equal(godotKey("F5"), "F5");
  assert.equal(godotKey("Weird"), null);
  assert.deepEqual([0, 1, 2].map(godotButton), [1, 3, 2]);
});
