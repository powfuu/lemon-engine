import { test } from "node:test";
import assert from "node:assert/strict";
import { codexOps, unwrapShell } from "./codexEvents.ts";

const root = "/g/juego";
const ops = (o: unknown) => codexOps(JSON.stringify(o), root);

// lemon-codex-AC-3
test("session id, assistant text (commentary and final) become chat ops", () => {
  assert.deepEqual(ops({ type: "thread.started", thread_id: "01ab" }), [{ op: "session", id: "01ab" }]);
  assert.deepEqual(ops({ type: "item.completed", item: { id: "item_0", type: "agent_message", text: "Voy a mirar", phase: "commentary" } }), [{ op: "assistant", text: "Voy a mirar" }]);
  assert.deepEqual(ops({ type: "item.completed", item: { id: "item_3", type: "agent_message", text: "listo", phase: "final_answer" } }), [{ op: "assistant", text: "listo" }]);
});

// lemon-codex-AC-3
test("commands map to run_command cards with live status and exit code", () => {
  const started = ops({ type: "item.started", item: { id: "item_2", type: "command_execution", command: "/bin/zsh -lc 'godot --headless --quit'", aggregated_output: "", exit_code: null, status: "in_progress" } });
  assert.deepEqual(started, [{ op: "tool", key: "item_2", name: "run_command", args: { command: "godot --headless --quit" }, status: "running" }]);
  const done = ops({ type: "item.completed", item: { id: "item_2", type: "command_execution", command: "/bin/zsh -lc 'ls'", aggregated_output: "a.gd\n", exit_code: 0, status: "completed" } });
  assert.deepEqual(done, [{ op: "tool", key: "item_2", name: "run_command", args: { command: "ls" }, status: "ok", output: "exit 0\na.gd\n" }]);
  const failed = ops({ type: "item.completed", item: { id: "item_4", type: "command_execution", command: "false", aggregated_output: "", exit_code: 1, status: "failed" } });
  assert.equal((failed[0] as { status: string }).status, "error");
});

// lemon-codex-AC-3
test("file changes map to edit/write/delete cards with project-relative paths", () => {
  const out = ops({ type: "item.completed", item: { id: "item_1", type: "file_change", status: "completed", changes: [
    { path: "/g/juego/scripts/player.gd", kind: "update" },
    { path: "/g/juego/art/new.png", kind: "add" },
    { path: "/g/juego/old.tscn", kind: "delete" },
  ] } });
  assert.deepEqual(out.map((o) => o.op === "tool" && [o.key, o.name, o.args.path, o.status]), [
    ["item_1:0", "edit_file", "scripts/player.gd", "ok"],
    ["item_1:1", "write_file", "art/new.png", "ok"],
    ["item_1:2", "delete_file", "old.tscn", "ok"],
  ]);
});

// lemon-codex-AC-3
test("failures become errors; warnings, usage and noise are ignored", () => {
  assert.deepEqual(ops({ type: "turn.failed", error: { message: "The 'x' model is not supported" } }), [{ op: "error", text: "The 'x' model is not supported" }]);
  assert.deepEqual(ops({ type: "error", message: "boom" }), [{ op: "error", text: "boom" }]);
  assert.deepEqual(ops({ type: "item.completed", item: { id: "i", type: "error", message: "metadata", severity: "warning" } }), []);
  assert.deepEqual(ops({ type: "turn.completed", usage: { input_tokens: 1 } }), []);
  assert.deepEqual(ops({ type: "item.started", item: { id: "t", type: "tool_call", tool: "exec" } }), []);
  assert.deepEqual(codexOps("not json", root), []);
});

// lemon-codex-AC-3
test("command output loses terminal colour codes; shell wrappers with inner quotes are unwrapped", () => {
  const done = ops({ type: "item.completed", item: { id: "c", type: "command_execution", command: "/bin/zsh -lc 'for n in a b; do echo \"$n\"; done'", aggregated_output: "\u001b[90m[ 16% ]\u001b[0m \u001b[1mloading\u001b[22m\nok\n", exit_code: 0, status: "completed" } });
  const t = done[0] as { args: { command: string }; output: string };
  assert.equal(t.args.command, 'for n in a b; do echo "$n"; done');
  assert.equal(t.output, "exit 0\n[ 16% ] loading\nok\n");
});


// lemon-codex-AC-3
test("unwrapShell handles unquoted, double-quoted multi-line and plain commands", () => {
  assert.equal(unwrapShell("/bin/zsh -lc pwd"), "pwd");
  assert.equal(unwrapShell('/bin/zsh -lc "cat > a.gd <<\'EOF\'\nextends Node\nEOF"'), "cat > a.gd <<'EOF'\nextends Node\nEOF");
  assert.equal(unwrapShell("bash -c 'echo hi'"), "echo hi");
  assert.equal(unwrapShell("ls -la"), "ls -la");
});
