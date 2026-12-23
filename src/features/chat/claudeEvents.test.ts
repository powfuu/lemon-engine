import { test } from "node:test";
import assert from "node:assert/strict";
import { claudeParser } from "./claudeEvents.ts";

const root = "C:\\juegos\\vigilia";
const line = (o: unknown) => JSON.stringify(o);

test("init gives the session id to resume", () => {
  const parse = claudeParser(root);
  assert.deepEqual(parse(line({ type: "system", subtype: "init", session_id: "s1" })), [{ op: "session", id: "s1" }]);
  assert.deepEqual(parse(line({ type: "system", subtype: "hook_started", session_id: "s1" })), []);
});

test("tool_use opens a card and its tool_result closes it with the same name and path", () => {
  const parse = claudeParser(root);
  const [open] = parse(line({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Write", input: { file_path: "C:\\juegos\\vigilia\\scenes\\main.gd", content: "x" } }] } }));
  assert.deepEqual(open, { op: "tool", key: "t1", name: "write_file", args: { path: "scenes/main.gd" }, status: "running" });
  const [done] = parse(line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "File created" }] } }));
  assert.deepEqual(done, { op: "tool", key: "t1", name: "write_file", args: { path: "scenes/main.gd" }, status: "ok", output: "File created" });
});

test("Bash becomes a command card and errors are marked", () => {
  const parse = claudeParser(root);
  parse(line({ type: "assistant", message: { content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: "godot --version" } }] } }));
  const [r] = parse(line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b1", is_error: true, content: [{ type: "text", text: "no encontrado" }] }] } }));
  assert.equal(r.op, "tool");
  assert.ok(r.op === "tool" && r.name === "run_command" && r.status === "error" && r.output === "no encontrado" && r.args.command === "godot --version");
});

test("assistant text, thinking ignored, failed result is an error", () => {
  const parse = claudeParser(root);
  assert.deepEqual(parse(line({ type: "assistant", message: { content: [{ type: "thinking", thinking: "..." }, { type: "text", text: "Hecho." }] } })), [{ op: "assistant", text: "Hecho." }]);
  assert.deepEqual(parse(line({ type: "result", subtype: "success", is_error: false, result: "Hecho." })), []);
  assert.deepEqual(parse(line({ type: "result", subtype: "error_max_turns", is_error: true, result: "" })), [{ op: "error", text: "Claude no pudo completar el turno (error_max_turns)" }]);
});

test("rate limit event becomes the usage windows", () => {
  const parse = claudeParser(root);
  const [op] = parse(line({ type: "rate_limit_event", written_at: "2026-12-23T20:49:53.399Z", rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.39, resetsAt: 1798067400 }, seven_day: { utilization: 0.06, resetsAt: 1798650000 } } } }));
  assert.deepEqual(op, { op: "limits", limits: { fiveHour: { utilization: 0.39, resetsAt: 1798067400 }, sevenDay: { utilization: 0.06, resetsAt: 1798650000 }, status: "allowed", updatedAt: "2026-12-23T20:49:53.399Z" } });
});

test("garbage lines are ignored", () => {
  assert.deepEqual(claudeParser(root)("Warning: this sign-in can end"), []);
});
