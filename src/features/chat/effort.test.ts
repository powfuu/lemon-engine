import { test } from "node:test";
import assert from "node:assert/strict";
import { effortOptions } from "./effort.ts";
const status = { path: null, version: null, login: "chatgpt" as const, models: ["m"], defaultModel: "m", defaultEffort: "xhigh",
  efforts: { m: { levels: ["low", "xhigh", "max"], default: "low" } } };
test("Codex uses the configured default and exposes the account's levels", () => {
  const opts = effortOptions("codex", "", "a", status);
  assert.deepEqual(opts.choice, { engine: "codex", model: "m", effort: "xhigh" });
  const saved = { [opts.key]: "max" };
  assert.equal(effortOptions("codex", "m", "a", status, saved).choice.effort, "max");
  assert.equal(effortOptions("codex", "m", "b", status, saved).choice.effort, "xhigh");
  assert.equal(effortOptions("codex", "", "a", { ...status, defaultEffort: "invalid" }, { [opts.key]: "gone" }).choice.effort, "low");
});
test("API omits effort by default and for incompatible models", () => {
  assert.equal(effortOptions("api", "gpt-4o", "a", status).levels.length, 0);
  const api = effortOptions("api", "gpt-5", "a", status);
  assert.equal(api.choice.effort, undefined);
  assert.equal(effortOptions("api", "gpt-5", "a", null, { [api.key]: "high" }).choice.effort, "high");
});
