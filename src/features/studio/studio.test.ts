import { test } from "node:test";
import assert from "node:assert/strict";
import { gameSlug } from "./slug.ts";

// lemon-motor-app-AC-10
test("gameSlug uses config/name, strips accents and spaces", () => {
  assert.equal(gameSlug('config/name="Mi Juego Épico!"\n', "carpeta"), "mi-juego-epico");
});

// lemon-motor-app-AC-10
test("gameSlug falls back to folder name, then juego", () => {
  assert.equal(gameSlug("[application]\n", "Mi_Carpeta"), "mi-carpeta");
  assert.equal(gameSlug('config/name=""', "***"), "juego");
  assert.equal(gameSlug("", ""), "juego");
});

// lemon-motor-app-AC-10
test("gameSlug is capped at 48 chars", () => {
  assert.ok(gameSlug(`config/name="${"a".repeat(80)}"`, "x").length <= 48);
});
