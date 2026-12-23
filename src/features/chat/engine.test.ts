import { test } from "node:test";
import assert from "node:assert/strict";
import { engineHandoff, engineModel, threadEngine } from "./engine.ts";

const u = (text: string, engine: "api" | "codex" | "claude") => ({ kind: "user", text, choice: { engine } });
const a = (text: string) => ({ kind: "assistant", text });

test("nothing to hand off in a new chat or when the same engine continues", () => {
  assert.equal(engineHandoff([], "claude"), "");
  assert.equal(engineHandoff([u("hola", "claude"), a("¡hola!")], "claude"), "");
});

test("switching engine passes the turns the new one has not seen", () => {
  const msgs = [u("crea un enemigo", "codex"), a("Creé enemy.gd"), { kind: "tool", text: undefined }, u("ponle vida", "codex"), a("Añadí vida")];
  const h = engineHandoff(msgs, "claude");
  assert.match(h, /^<conversacion_previa>/);
  assert.match(h, /Usuario: crea un enemigo/);
  assert.match(h, /Asistente: Añadí vida/);
});

test("coming back only carries what happened since its own last turn", () => {
  const msgs = [u("uno", "claude"), a("respuesta claude"), u("dos", "codex"), a("respuesta codex")];
  const h = engineHandoff(msgs, "claude");
  assert.doesNotMatch(h, /uno|respuesta claude/);
  assert.match(h, /Usuario: dos/);
  assert.match(h, /Asistente: respuesta codex/);
});

test("chat engine overrides the default; models per engine", () => {
  assert.equal(threadEngine({ engine: "claude" }, { engine: "api" }), "claude");
  assert.equal(threadEngine({}, { engine: "codex" }), "codex");
  const s = { engine: "api" as const, codexModel: "gpt-x", claudeModel: "sonnet", claudeModels: { codigo: "opus" as const }, models: { general: "Astra", codigo: "Astra", sprites: "gpt-image-1", analisis: "Astra", historia: "Astra", bugs: "Astra" } };
  assert.equal(engineModel("claude", { role: "codigo" }, s), "opus");
  assert.equal(engineModel("claude", { role: "bugs" }, s), "sonnet");
  assert.equal(engineModel("codex", { role: "bugs" }, s), "gpt-x");
  assert.equal(engineModel("api", { role: "general" }, s), "Astra");
});

test("only connected engines are used: own > default > first connected (accounts first)", async () => {
  const { pickEngine } = await import("./engine.ts");
  assert.equal(pickEngine("codex", "api", { codex: true, api: true }), "codex");
  assert.equal(pickEngine("codex", "api", { api: true }), "api"); // own one got disconnected
  assert.equal(pickEngine(undefined, "api", { claudeApi: true, codex: true }), "codex");
  assert.equal(pickEngine(undefined, "claude", { claude: true }), "claude");
  assert.equal(pickEngine("claudeApi", "api", {}), "claudeApi"); // nothing connected: keep the choice
});
