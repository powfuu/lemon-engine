import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, PRESETS, activeCustom, isProtected, mergeLibrary, newRuleId, parseConfig, referenceFilePath, renderRules, violations } from "./config.ts";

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
test("defaults protect existing art and keep production + design presets on", () => {
  assert.ok(DEFAULT_CONFIG.presets.includes("aaa-steam") && DEFAULT_CONFIG.presets.includes("preserve-design"));
  assert.ok(DEFAULT_CONFIG.protected.length > 0);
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
test("renderRules includes every chosen preset, the project notes and the protected paths", () => {
  const r = renderRules({ presets: ["preserve-design", "anime"], notes: "Paleta: negro, granate y oro.", protected: ["art/**", "scenes/ui/**"], references: [] }, { allowDesign: false });
  assert.match(r, /Conservar el diseño/);
  assert.match(r, /Estilo anime/);
  assert.match(r, /Paleta: negro, granate y oro\./);
  assert.match(r, /art\/\*\*/);
  assert.match(r, /NO tienes permiso/);
  assert.match(renderRules({ ...DEFAULT_CONFIG }, { allowDesign: true }), /permiso explícito/);
});

// lemon-agent-AC-3
test("isProtected matches globs; violations only count edits/deletes of existing protected files", () => {
  const prot = ["art/**", "scenes/ui/*.tscn", "project.godot"];
  assert.ok(isProtected("art/eva/idle.png", prot));
  assert.ok(isProtected("scenes/ui/hud.tscn", prot));
  assert.ok(!isProtected("scenes/ui/sub/x.tscn", prot));
  assert.ok(isProtected("project.godot", prot));
  assert.ok(!isProtected("scripts/player.gd", prot));
  const v = violations([{ status: "M", path: "art/eva.png" }, { status: "A", path: "art/nuevo.png" }, { status: "D", path: "art/old.png" }, { status: "M", path: "scripts/a.gd" }], prot);
  assert.deepEqual(v.map((c) => c.path), ["art/eva.png", "art/old.png"]);
});

const mine = { id: "u-eva", title: "Reglas de Eva", description: "Diseño fijo de Eva", rules: ["Eva lleva la espada a la espalda", "Pelo negro corto"] };

// lemon-agent-AC-5
test("custom rules travel with the project and are rendered when active", () => {
  const c = parseConfig(JSON.stringify({ presets: ["anime", "u-eva"], custom: [mine], notes: "", protected: [] }));
  assert.deepEqual(c.presets, ["anime", "u-eva"], "custom ids are kept");
  assert.equal(c.custom[0]!.title, "Reglas de Eva");
  const r = renderRules(c, { allowDesign: false });
  assert.match(r, /## Reglas de Eva/);
  assert.match(r, /Pelo negro corto/);
  // Inactive custom rule: not rendered.
  assert.doesNotMatch(renderRules({ ...c, presets: ["anime"] }, { allowDesign: false }), /Reglas de Eva/);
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
  assert.deepEqual(c.protected, ["scenes/ui/**"]);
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
  const on = renderRules(withEnemies(true, ["slime.png"]), { allowDesign: false });
  assert.match(on, /\.lemon\/references\/enemies\/slime\.png/);
  assert.match(on, /enemig/);
  assert.doesNotMatch(renderRules(withEnemies(false, ["slime.png"]), { allowDesign: false }), /\.lemon\/references\/enemies\//);
  assert.doesNotMatch(renderRules(withEnemies(true, []), { allowDesign: false }), /\.lemon\/references\/enemies\//);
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
