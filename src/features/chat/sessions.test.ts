import { test } from "node:test";
import assert from "node:assert/strict";
import { isDockChat, groupOf, sessionsOf, sessionsPrompt } from "./sessions.ts";

const t = (id: string, extra: Record<string, unknown> = {}) => ({ id, projectId: "/g", agentId: "general", title: id, messages: [], turns: [], busy: false, updatedAt: 1, ...extra });

// lemon-sessions-AC-1
test("sessions of a chat share its group; legacy threads are their own group", () => {
  const threads = { a: t("a", { group: "a" }), b: t("b", { group: "a", updatedAt: 2 }), c: t("c"), d: t("d", { projectId: "/otro", group: "a" }) };
  assert.equal(groupOf(threads.c), "c");
  assert.deepEqual(sessionsOf(threads, threads.b).map((x) => x.id), ["a", "b"], "same project + group, creation order");
  assert.deepEqual(sessionsOf(threads, threads.c).map((x) => x.id), ["c"]);
});

// lemon-sessions-AC-2
test("each session is told its own job and the other sessions' jobs", () => {
  const me = t("b", { group: "a", title: "Sesión 2", focus: "IA de enemigos" });
  const other = t("a", { group: "a", title: "Sesión 1", focus: "UI del inventario", busy: true });
  const p = sessionsPrompt(me, [other, me]);
  assert.match(p, /Sesión 2/);
  assert.match(p, /IA de enemigos/);
  assert.match(p, /Sesión 1.*UI del inventario.*trabajando ahora/s);
  assert.match(p, /No modifiques/);
  assert.equal(sessionsPrompt(me, [me]), "", "alone: nothing to coordinate");
});

// lemon-3d-studio-AC-11
test("a 3D model's chat and background work stay out of the assistant's chats", () => {
  assert.equal(isDockChat({}), true);
  assert.equal(isDockChat({ model: "eva" }), false);
  assert.equal(isDockChat({ worker: true }), false);
});
