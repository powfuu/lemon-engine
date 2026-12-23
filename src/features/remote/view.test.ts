import { test } from "node:test";
import assert from "node:assert/strict";
import { phoneMessages, phoneThread } from "./view.ts";
import type { ChatMessage, ChatThread } from "../chat/chatStore.ts";

const thread = (id: string, updatedAt: number): ChatThread => ({
  id, projectId: "/g", agentId: "a", title: id, messages: [], turns: [], busy: false, updatedAt,
});

test("el móvil ve texto, nunca los bytes de una imagen", () => {
  const messages: ChatMessage[] = [
    { id: "u", kind: "user", text: "dibuja un rectángulo", images: ["data:image/png;base64,AAAA"], at: 1 },
    { id: "a", kind: "assistant", text: "data:image/png;base64,BBBB", model: "m", at: 2, turnId: "t" },
    { id: "n", kind: "note", text: "  listo  ", at: 3 },
  ];
  assert.deepEqual(phoneMessages(messages), [
    { id: "u", role: "user", text: "dibuja un rectángulo", files: [{ kind: "image", name: "imagen" }] },
    { id: "n", role: "note", text: "listo" },
  ]);
  assert.deepEqual(phoneMessages([{ id: "p", kind: "user", text: "mira", images: ["media:image/art/hero.png"], at: 4 }]), [
    { id: "p", role: "user", text: "mira", files: [{ kind: "image", name: "hero.png", path: "art/hero.png" }] },
  ]);
  const threads = [thread("viejo", 1), thread("nuevo", 5), { ...thread("otro", 9), projectId: "/otro" }];
  assert.deepEqual(phoneThread(threads, "/g", "viejo").threads.map((t) => t.id), ["nuevo", "viejo"]);
  assert.equal(phoneThread(threads, "/g", undefined).threadId, "nuevo");
});

test("el chat del móvil conserva el formato y trae herramientas estructuradas", () => {
  const [a, tool] = phoneMessages([
    { id: "a", kind: "assistant", text: "Hecho:\r\n\n\n\n- uno\n- dos\n\n```gd\nprint(1)\n```", model: "m", at: 1, turnId: "t" },
    { id: "t1", kind: "tool", turnId: "t", callId: "c", name: "edit_file", args: { path: "scenes/main.gd" }, status: "running", startedAt: 1 },
  ] as ChatMessage[]);
  assert.equal(a!.text, "Hecho:\n\n- uno\n- dos\n\n```gd\nprint(1)\n```");
  assert.deepEqual(tool, { id: "t1", role: "tool", text: "Editando scenes/main.gd", tool: { verb: "Editando", target: "scenes/main.gd", status: "running" } });
  const long = phoneMessages([{ id: "l", kind: "assistant", text: "x".repeat(9000), model: "m", at: 1, turnId: "t" }])[0]!;
  assert.equal(long.text.length, 6001);
});
