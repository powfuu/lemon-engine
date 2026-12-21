import { test } from "node:test";
import assert from "node:assert/strict";
import { turnProgress } from "./progress.ts";
import type { ChatThread } from "./chatStore.ts";

const thread = (extra: Partial<ChatThread>): ChatThread => ({
  id: "t", projectId: "/g", agentId: "a", title: "x", messages: [], turns: [], busy: true, ...extra,
});

test("un prompt en curso dice el paso real, sin un porcentaje inventado", () => {
  assert.equal(turnProgress(thread({ busy: false })), null);
  assert.deepEqual(turnProgress(thread({ turns: [{ id: "u", startedAt: 1, status: "running", checkpoints: [] }] })), { step: 1, label: "empezando", since: 1 });
  const t = thread({
    turns: [{ id: "u", startedAt: 1, status: "running", checkpoints: [] }],
    messages: [
      { id: "1", kind: "tool", turnId: "u", callId: "c", name: "edit_file", args: { path: "scenes/player.gd" }, status: "ok", startedAt: 1 },
      { id: "2", kind: "tool", turnId: "u", callId: "d", name: "run_command", args: { command: "godot --headless" }, status: "running", startedAt: 2 },
    ],
  });
  assert.deepEqual(turnProgress(t), { step: 2, label: "ejecutando godot", since: 1 });
});
