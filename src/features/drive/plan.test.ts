import { test } from "node:test";
import assert from "node:assert/strict";
import { newWave, parseTasks, planPrompt, taskPrompt, tasksJson, upgradeWave, urlLines, waveBrief, type BriefContext, type TaskFile } from "./plan.ts";

const ctx = (p: Partial<BriefContext> = {}): BriefContext => ({ dir: "C:/g/.lemon/drive/w/r", engine: "codex", openaiKey: false, startedAt: Date.now(), ...p });

test("parseTasks accepts the object form, fixes ids and statuses", () => {
  const f = parseTasks(JSON.stringify({ complete: true, tasks: [{ id: "A", title: " Uno ", status: "done", result: "ok" }, { id: "A", title: "Dos", status: "raro" }, { title: "" }, { title: "Tres" }] }));
  assert.ok(typeof f !== "string");
  const t = (f as TaskFile).tasks;
  assert.equal(t.length, 3);
  assert.deepEqual(t.map((x) => x.id), ["A", "Ab", "T4"]);
  assert.equal(t[0]!.title, "Uno");
  assert.equal(t[1]!.status, "pending");
  assert.equal((f as TaskFile).complete, true);
});

test("parseTasks accepts a bare array and reports bad files", () => {
  const f = parseTasks(JSON.stringify([{ title: "x" }]));
  assert.ok(typeof f !== "string" && f.tasks.length === 1 && !f.complete);
  assert.match(parseTasks("{nope") as string, /JSON/);
  assert.match(parseTasks("{\"tasks\": []}") as string, /no tiene tareas/);
  assert.match(parseTasks("{\"x\": 1}") as string, /tasks/);
});

test("tasksJson round-trips", () => {
  const f = parseTasks(JSON.stringify({ tasks: [{ id: "T1", title: "a", status: "blocked", result: "r" }] })) as TaskFile;
  assert.deepEqual(parseTasks(tasksJson(f)), f);
});

test("urlLines keeps only links", () => {
  assert.deepEqual(urlLines("https://a.com/x\n  nota\nhttp://b.org  https://c.io/v?q=1"), ["https://a.com/x", "http://b.org", "https://c.io/v?q=1"]);
});

test("upgradeWave fills new fields of first-version waves", () => {
  const w = upgradeWave({ id: "1", projectId: "p", title: "t", roles: ["qa", "gone"], evidence: { tests: false } } as never);
  assert.equal(w.references, "");
  assert.equal(w.budget, 0);
  assert.deepEqual(w.roles, ["qa"]);
  assert.equal(w.evidence.tests, false);
  assert.equal(w.evidence.video, true);
  assert.equal(w.permissions.art, true);
});

test("brief carries the explicit authorization, generators and memory files", () => {
  const w = { ...newWave("p", "w"), title: "Anime", objective: "Redibujar el mapa", budget: 300 };
  const b = waveBrief(w, ctx({ budgetEnd: Date.now() + 299 * 60000 }));
  assert.match(b, /AUTORIZACIÓN EXPLÍCITA/);
  assert.match(b, /Conservar el diseño/);
  assert.match(b, /generated_images/);
  assert.match(b, /tasks\.json/);
  assert.match(b, /300 min/);
  const noGen = waveBrief({ ...w, permissions: { ...w.permissions, art: false } }, ctx({ engine: "claude" }));
  assert.match(noGen, /No hay generador de imágenes/);
  assert.doesNotMatch(noGen, /MODIFICAR Y SUSTITUIR ARTE/);
  assert.match(waveBrief(w, ctx({ engine: "claude", openaiKey: true })), /lemon-image/);
});

test("plan and task prompts", () => {
  const w = { ...newWave("p", "w"), title: "x", objective: "y" };
  assert.match(planPrompt(w, ctx()), /entre 20 y 120 tareas/);
  const f = parseTasks(JSON.stringify({ tasks: [{ id: "T1", title: "Fondo", status: "done", result: "hecho" }, { id: "T2", title: "Suelo", detail: "tiles", verify: "captura" }] })) as TaskFile;
  const p = taskPrompt(w, ctx(), f.tasks[1]!, 1, f);
  assert.match(p, /Tarea 2 de 2 \(1 hechas\): \[T2\] Suelo/);
  assert.match(p, /T1 Fondo: hecho/);
  assert.match(p, /Verificación: captura/);
});
