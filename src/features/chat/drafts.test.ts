import { test } from "node:test";
import assert from "node:assert/strict";
import { clearSent } from "./drafts.ts";

test("the composer's own send empties it", () => {
  const d = { t: { text: "hola", images: ["a"] } };
  assert.deepEqual(clearSent(d, "t", "hola", ["a"]).t, { text: "", images: [] });
});

test("a queued message starting keeps what the user is typing", () => {
  const d = { t: { text: "escribiendo…", images: [] } };
  assert.equal(clearSent(d, "t", "mensaje en cola", []), d);
  assert.equal(clearSent(d, "t", "escribiendo…", ["x"]), d);
  assert.equal(clearSent({}, "t", "x", []).t, undefined);
});
