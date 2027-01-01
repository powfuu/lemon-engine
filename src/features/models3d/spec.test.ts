import assert from "node:assert/strict";
import { test } from "node:test";
import { createPrompt, fixPrompt, isStale, modelSlug, modifyPrompt, overrides, sources, starter, starterFrom, type Param } from "./spec.ts";
import { envBlock } from "../chat/env.ts";
import { toolOutputsInput } from "../chat/chatParse.ts";

const P = (name: string, value: number, def: number): Param => ({ name, type: "num", label: name, value, default: def, min: 0, max: 9 });

// lemon-3d-studio-AC-8
test("model names become safe, unique folders", () => {
  assert.equal(modelSlug("Éva: la Bruja (v2)"), "eva_la_bruja_v2");
  assert.equal(modelSlug("Eva", ["eva", "eva_2"]), "eva_3");
  assert.equal(modelSlug("../.."), "modelo");
  assert.match(modelSlug("x".repeat(90)), /^x{40}$/);
});

// lemon-3d-studio-AC-6
test("a changed parameter is saved alone, and going back to the default removes it", () => {
  const ps = [P("alto", 1, 1), P("ancho", 3, 2)];
  assert.deepEqual(overrides(ps, "alto", 5), { alto: 5, ancho: 3 });
  assert.deepEqual(overrides(ps, "ancho", 2), {});
});

// lemon-3d-studio-AC-6
test("stale when sources are newer than the build", () => {
  assert.equal(isStale({ source: 5, built: 0 }), true);
  assert.equal(isStale({ source: 5, built: 6 }), false);
});

// lemon-3d-studio-AC-5
test("every engine is told how to make 2D characters, on both systems", () => {
  for (const os of ["Mac", "Windows"]) {
    Object.defineProperty(globalThis, "navigator", { value: { userAgent: os }, configurable: true });
    const t = envBlock({});
    assert.ok(t.includes("lemon-2d sheet") && t.includes("personajes2d/"), os);
    assert.equal(t.includes("& $env:LEMON_TOOLS lemon-2d"), os === "Windows");
  }
});

// lemon-3d-studio-AC-5
test("the API engine receives the render as an image, the rest as text", () => {
  const [a, b] = toolOutputsInput([{ callId: "1", output: "ok" }, { callId: "2", output: "vista", see: "data:image/png;base64,AA" }]) as { output: unknown }[];
  assert.equal(a!.output, "ok");
  assert.deepEqual(b!.output, [{ type: "input_text", text: "vista" }, { type: "input_image", image_url: "data:image/png;base64,AA" }]);
});

test("prompts name the files, and names cannot break the starter code", () => {
  assert.ok(createPrompt("eva", "Eva", "character", "con espada", ["front.png"]).includes("models3d/eva/model.py"));
  assert.ok(starter("character", 'E"va\nimport os').includes('Character("E\\"va import os"'));
  assert.ok(fixPrompt("eva", { ok: false, slug: "eva", error: "x", line: 4 }).includes("línea 4"));
  assert.ok(!fixPrompt("eva", { ok: true, slug: "eva", issues: [{ level: "info", code: "a", message: "nota", fix: "" }] }).includes("nota"));
});

// lemon-3d-studio-AC-9
test("modifying loads the asset itself and says not to touch the original", () => {
  assert.ok(starterFrom("art/es\"pada.glb").includes('base("res://art/es\\"pada.glb")'));
  assert.ok(starterFrom("art/heroe.PNG").includes("height=p.alto"));
  assert.match(modifyPrompt("e2", "E2", { path: "art/e.glb" }, "hoja azul", []), /MODIFICA el asset `art\/e\.glb`[^]*no toques el archivo original[^]*hoja azul/);
  assert.match(modifyPrompt("e2", "E2", { path: "x", slug: "eva" }, "", ["ref1.png"]), /no toques `models3d\/eva`[^]*ref1\.png/);
});

// lemon-3d-studio-AC-10
test("project assets are offered once, and only images as references", () => {
  const l = sources(["art/a.png", "art/b.GLB", "models3d/eva/refs/front.png", "assets/models/eva/eva.glb", "assets/models/otro/o.glb", "main.gd", "i.svg"], [{ slug: "eva", files: ["views.png"] }, { slug: "nuevo", files: [] }]);
  assert.deepEqual(l.map((s) => s.label), ["eva", "nuevo", "b", "o", "a"]);
  assert.deepEqual(l.filter((s) => s.image).map((s) => s.path), [".lemon/3d/eva/views.png", "art/a.png"]);
});

// lemon-3d-studio-AC-12
test("an image becomes one whole 3D model, never separate views", () => {
  const p = modifyPrompt("eva", "Eva", { path: "art/EVA.webp" }, "", []);
  assert.match(p, /UN único modelo 3D completo[^]*nunca como opciones u orientaciones separadas/);
  assert.ok(!p.includes("no lo recrees"));
  assert.ok(modifyPrompt("e", "E", { path: "a.glb" }, "", []).includes("no lo recrees"));
});

// lemon-3d-studio-AC-13
test("every new model asks for a finished result by default", () => {
  for (const p of [createPrompt("a", "A", "character", "", []), modifyPrompt("a", "A", { path: "a.png" }, "", [])]) assert.match(p, /Nivel de acabado[^]*inventario/);
  assert.ok(!modifyPrompt("a", "A", { path: "a.glb" }, "", []).includes("Nivel de acabado"));
});

// lemon-3d-studio-AC-14
test("a 3D file given as reference tells the AI how to open it", () => {
  const p = modifyPrompt("eva", "Eva", { path: "a.png" }, "", ["ref1.blend", "front.png"]);
  assert.match(p, /`ref1\.blend` es un modelo 3D: ábrelo con `lemon-3d look eva ref1\.blend`/);
  assert.match(p, /body_from\("refs\/ref1\.blend"\)/); // lemon-3d-studio-AC-15
  assert.ok(!modifyPrompt("eva", "Eva", { path: "a.png" }, "", ["front.png"]).includes("lemon-3d look"));
});
