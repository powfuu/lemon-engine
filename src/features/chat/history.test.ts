import { test } from "node:test";
import assert from "node:assert/strict";
import { historyStep } from "./history.ts";

const past = ["primero", "segundo", "tercero"]; // oldest → newest

// lemon-history-AC-1
test("↑ walks back from the newest message; ↓ returns to the draft being typed", () => {
  let s = { index: -1, draft: "" };
  s = historyStep(past, s, "up", "a medio escribir");
  assert.deepEqual(s, { index: 2, draft: "a medio escribir", text: "tercero" });
  s = historyStep(past, s, "up", "tercero");
  assert.equal(s.text, "segundo");
  s = historyStep(past, s, "up", "segundo");
  s = historyStep(past, s, "up", "primero");
  assert.equal(s.text, "primero", "stays on the oldest");
  s = historyStep(past, s, "down", "primero");
  assert.equal(s.text, "segundo");
  s = historyStep(past, s, "down", "segundo");
  s = historyStep(past, s, "down", "tercero");
  assert.deepEqual(s, { index: -1, draft: "a medio escribir", text: "a medio escribir" }, "back to the draft");
});

// lemon-history-AC-1
test("no history or ↓ at the draft does nothing", () => {
  assert.equal(historyStep([], { index: -1, draft: "" }, "up", "x").text, undefined);
  assert.equal(historyStep(past, { index: -1, draft: "" }, "down", "x").text, undefined);
});
