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
    { role: "user", text: "dibuja un rectángulo", files: [{ kind: "image", name: "imagen" }] },
    { role: "note", text: "listo" },
  ]);
  assert.deepEqual(phoneMessages([{ id: "p", kind: "user", text: "mira", images: ["media:image/art/hero.png"], at: 4 }]), [
    { role: "user", text: "mira", files: [{ kind: "image", name: "hero.png", path: "art/hero.png" }] },
  ]);
  const threads = [thread("viejo", 1), thread("nuevo", 5), { ...thread("otro", 9), projectId: "/otro" }];
  assert.deepEqual(phoneThread(threads, "/g", "viejo").threads.map((t) => t.id), ["nuevo", "viejo"]);
  assert.equal(phoneThread(threads, "/g", undefined).threadId, "nuevo");
});
