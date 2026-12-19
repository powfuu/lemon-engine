import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContext, sectionDir, sectionKey } from "./sections.ts";

// lemon-motor-app-AC-10
test("sectionDir and sectionKey", () => {
  assert.equal(sectionDir("game", "bugs", "mi-juego"), "@studio/games/mi-juego/sections/bugs");
  assert.equal(sectionDir("global", "bugs", "x"), "@studio/sections/bugs");
  assert.equal(sectionKey("game", "bugs", "mi-juego"), "games/mi-juego/bugs");
  assert.equal(sectionKey("global", "bugs", "x"), "global/bugs");
});

// lemon-motor-app-AC-10
test("buildContext orders game before global and handles empty", () => {
  assert.equal(buildContext([]), "");
  const out = buildContext([
    { scope: "global", section: "bugs", path: "a.md", text: "GGG" },
    { scope: "game", section: "bugs", path: "b.md", text: "JJJ" },
    { scope: "game", section: "sprites", path: "c.md", text: "SSS" },
  ]);
  assert.ok(out.startsWith("## Contexto del equipo"));
  assert.ok(out.indexOf("SSS") < out.indexOf("JJJ"));
  assert.ok(out.indexOf("JJJ") < out.indexOf("GGG"));
  assert.ok(out.includes("### Bugs (Juego) · b.md"));
});

// lemon-motor-app-AC-10
test("buildContext truncates at the cap", () => {
  const out = buildContext([{ scope: "game", section: "bugs", path: "a.md", text: "x".repeat(500) }], 100);
  assert.ok(out.length <= 120);
  assert.ok(out.includes("…(recortado)"));
});
