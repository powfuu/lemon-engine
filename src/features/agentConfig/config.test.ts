import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, PRESETS, STYLE_LIMIT, activeCustom, mergeLibrary, newRuleId, parseConfig, referenceFilePath, renderRules, styleFilePath } from "./config.ts";

// lemon-agent-AC-1
test("presets are complete: id, title, description and substantial rules; no duplicates", () => {
  const ids = PRESETS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const p of PRESETS) {
    assert.ok(p.title && p.description, p.id);
    assert.ok(p.rules.length >= 6, `${p.id} has at least 6 rules`);
  }
  for (const id of ["aaa-steam", "preserve-design", "anime", "dark-fantasy", "godot4", "qa", "safety"]) assert.ok(ids.includes(id), id);
});

// lemon-agent-AC-1
test("defaults keep production presets on and start without a global art style", () => {
  assert.ok(DEFAULT_CONFIG.presets.includes("aaa-steam") && DEFAULT_CONFIG.presets.includes("preserve-design"));
  assert.deepEqual(DEFAULT_CONFIG.style, []);
});

// lemon-agent-AC-2
test("parseConfig tolerates missing/invalid files and unknown presets", () => {
  assert.deepEqual(parseConfig(""), DEFAULT_CONFIG);
  assert.deepEqual(parseConfig("{nope"), DEFAULT_CONFIG);
  const c = parseConfig(JSON.stringify({ presets: ["anime", "inventado"], notes: "Eva lleva siempre la espada a la espalda", protected: ["art/**"] }));
  assert.deepEqual(c.presets, ["anime"]);
  assert.equal(c.notes, "Eva lleva siempre la espada a la espalda");
});

// lemon-agent-AC-2
test("renderRules includes every chosen preset, the project notes and the global art style", () => {
  const r = renderRules({ presets: ["preserve-design", "anime"], notes: "Paleta: negro, granate y oro.", references: [], custom: [], style: ["eva.png"] });
  assert.match(r, /Conservar el diseño/);
  assert.match(r, /Estilo anime/);
  assert.match(r, /Paleta: negro, granate y oro\./);
  assert.match(r, /\.lemon\/style\/eva\.png/);
  assert.match(r, /antes de escribir/);
  assert.doesNotMatch(r, /NO tienes permiso/);
  assert.doesNotMatch(r, /Archivos protegidos/);
  assert.doesNotMatch(renderRules(DEFAULT_CONFIG), /Estilo de arte global/);
});

const mine = { id: "u-eva", title: "Reglas de Eva", description: "Diseño fijo de Eva", rules: ["Eva lleva la espada a la espalda", "Pelo negro corto"] };

// lemon-agent-AC-5
test("custom rules travel with the project and are rendered when active", () => {
  const c = parseConfig(JSON.stringify({ presets: ["anime", "u-eva"], custom: [mine], notes: "", protected: [] }));
  assert.deepEqual(c.presets, ["anime", "u-eva"], "custom ids are kept");
  assert.equal(c.custom[0]!.title, "Reglas de Eva");
  const r = renderRules(c);
  assert.match(r, /## Reglas de Eva/);
  assert.match(r, /Pelo negro corto/);
  // Inactive custom rule: not rendered.
  assert.doesNotMatch(renderRules({ ...c, presets: ["anime"] }), /Reglas de Eva/);
});

// lemon-agent-AC-5
test("library merge adds teammates' rules without overwriting local edits; snapshot keeps only active ones", () => {
  const local = [{ ...mine, rules: ["editada localmente"] }];
  const other = { id: "u-ui", title: "UI", description: "", rules: ["Cinzel en menús"] };
  const merged = mergeLibrary(local, [mine, other]);
  assert.deepEqual(merged.map((m) => m.id), ["u-eva", "u-ui"]);
  assert.deepEqual(merged[0]!.rules, ["editada localmente"]);
  assert.deepEqual(activeCustom(merged, ["u-ui", "anime"]).map((m) => m.id), ["u-ui"]);
  assert.match(newRuleId("Mi Regla Ñandú!"), /^u-mi-regla-nandu-[a-z0-9]{4}$/);
});

const CATALOG = ["player", "enemies", "npcs", "tiles", "backgrounds", "props", "ui", "vfx", "textures", "sfx", "music", "voice"];

// reference-rules-AC-1
test("old agent.json without references gets every category off and keeps the written rules", () => {
  const c = parseConfig(JSON.stringify({ presets: ["godot4", "qa"], notes: "El pueblo se llama Lumen", protected: ["scenes/ui/**"] }));
  assert.deepEqual(c.presets, ["godot4", "qa"]);
  assert.equal(c.notes, "El pueblo se llama Lumen");
  assert.deepEqual(c.style, []);
  assert.equal("protected" in c, false);
  assert.deepEqual(c.references.map((r) => r.id), CATALOG);
  for (const r of c.references) {
    assert.equal(r.enabled, false);
    assert.deepEqual(r.files, []);
  }
});

// reference-rules-AC-2
test("renderRules names enemy files only when that category is on and has files", () => {
  const base = parseConfig(JSON.stringify({ presets: ["anime"], notes: "", protected: [] }));
  const withEnemies = (enabled: boolean, files: string[]) => ({
    ...base,
    references: base.references.map((r) => (r.id === "enemies" ? { ...r, enabled, files } : r)),
  });
  const on = renderRules(withEnemies(true, ["slime.png"]));
  assert.match(on, /\.lemon\/references\/enemies\/slime\.png/);
  assert.match(on, /enemig/);
  assert.doesNotMatch(renderRules(withEnemies(false, ["slime.png"])), /\.lemon\/references\/enemies\//);
  assert.doesNotMatch(renderRules(withEnemies(true, [])), /\.lemon\/references\/enemies\//);
});

// reference-rules-AC-3
test("preset ids stay stable and visual presets follow active reference files", () => {
  assert.deepEqual(PRESETS.map((p) => p.id), ["aaa-steam", "preserve-design", "anime", "dark-fantasy", "godot4", "qa", "performance", "safety"]);
  for (const p of PRESETS) assert.ok(p.rules.length >= 6, p.id);
  for (const id of ["preserve-design", "anime"]) {
    const text = PRESETS.find((p) => p.id === id)!.rules.join("\n");
    assert.match(text, /referencias activas/);
    assert.match(text, /el estilo sale de esos archivos/);
    assert.match(text, /no se inventa otro/);
  }
});

// reference-rules-AC-4
test("referenceFilePath drops directories and keeps a safe basename", () => {
  assert.equal(referenceFilePath("enemies", "../a/slime.png"), ".lemon/references/enemies/slime.png");
  assert.equal(referenceFilePath("enemies", "..\\a\\slime.png"), ".lemon/references/enemies/slime.png");
  assert.equal(referenceFilePath("tiles", "floor.png"), ".lemon/references/tiles/floor.png");
});

test("style images stay inside .lemon/style and cap at 10", () => {
  assert.equal(styleFilePath("../a/eva.png"), ".lemon/style/eva.png");
  assert.equal(styleFilePath("..\\a\\hero.JPG"), ".lemon/style/hero.JPG");
  assert.equal(styleFilePath("notas.txt"), ".lemon/style/estilo.png");
  const many = Array.from({ length: 12 }, (_, i) => `../x/s${i}.png`);
  const c = parseConfig(JSON.stringify({ presets: ["godot4"], notes: "", style: many }));
  assert.equal(c.style.length, STYLE_LIMIT);
  assert.deepEqual(c.style[0], "s0.png");
  assert.equal(new Set(c.style).size, STYLE_LIMIT);
});
