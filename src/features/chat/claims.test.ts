import assert from "node:assert";
import { beforeEach, test } from "node:test";
import { claim, releaseAll, resetClaims } from "./claims.ts";

const busy = new Set<string>(["t1", "t2"]);
const isBusy = (t: string) => busy.has(t);
beforeEach(() => {
  resetClaims();
  busy.clear();
  busy.add("t1");
  busy.add("t2");
});

// lemon-motor-app-AC-agent-safety lemon-motor-app-AC-12
test("second busy thread is denied and gets the owner id", () => {
  assert.equal(claim("a.gd", "t1", isBusy), null);
  assert.equal(claim("a.gd", "t2", isBusy), "t1");
});

// lemon-motor-app-AC-agent-safety lemon-motor-app-AC-12
test("same thread re-claims fine", () => {
  assert.equal(claim("a.gd", "t1", isBusy), null);
  assert.equal(claim("a.gd", "t1", isBusy), null);
});

// lemon-motor-app-AC-agent-safety lemon-motor-app-AC-12
test("stale owner is replaced", () => {
  claim("a.gd", "t1", isBusy);
  busy.delete("t1");
  assert.equal(claim("a.gd", "t2", isBusy), null);
});

// lemon-motor-app-AC-agent-safety lemon-motor-app-AC-12
test("releaseAll frees paths and normalizes keys", () => {
  claim("./Dir//a.gd", "t1", isBusy);
  assert.equal(claim("Dir/a.gd", "t2", isBusy), "t1");
  releaseAll("t1");
  assert.equal(claim("Dir/a.gd", "t2", isBusy), null);
});
