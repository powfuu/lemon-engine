import { test } from "node:test";
import assert from "node:assert/strict";
import { interrupted } from "./recovery.ts";
import type { ChatThread } from "./chatStore.ts";

const base: ChatThread = { id: "t", projectId: "/g", agentId: "a", title: "x", messages: [], turns: [], busy: true };

// lemon-codex-AC-3
test("a turn left running by closing the app is stopped, its commands cancelled and a note explains it", () => {
  const t = interrupted({
    ...base,
    turns: [{ id: "u1", startedAt: 1, status: "running", checkpoints: [] }],
    messages: [{ id: "m", kind: "tool", turnId: "u1", callId: "c", name: "run_command", args: {}, status: "running", startedAt: 1 }],
  });
  assert.equal(t.busy, false);
  assert.equal(t.turns[0]!.status, "stopped");
  assert.equal(t.messages[0]!.kind === "tool" && t.messages[0]!.status, "cancelled");
  assert.match(t.messages.at(-1)!.kind === "note" ? t.messages.at(-1)!.text : "", /se cortó.*continúa/);
});

// lemon-codex-AC-3
test("finished conversations are left untouched", () => {
  const t = { ...base, busy: false, turns: [{ id: "u", startedAt: 1, status: "done" as const, checkpoints: [] }] };
  assert.equal(interrupted(t), t);
});
