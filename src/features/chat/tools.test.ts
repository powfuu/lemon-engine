import assert from "node:assert";
import { test } from "node:test";
import { defaultImagePath, formatHits, truncate } from "./toolFormat.ts";

// lemon-motor-app-AC-chat lemon-motor-app-AC-4
test("truncate boundary", () => {
  assert.equal(truncate("abcd", 4), "abcd");
  assert.equal(truncate("abcde", 4), "abcd\n…(recortado)");
});

// lemon-motor-app-AC-chat lemon-motor-app-AC-4 lemon-motor-app-AC-5
test("defaultImagePath slugs the prompt", () => {
  const p = defaultImagePath("Un Dragón verde, ¡épico! con alas enormes y fuego en la boca todo el día", 5);
  assert.match(p, /^assets\/sprites\/generated\/[a-z0-9-]{1,40}-5\.png$/);
  assert.ok(p.includes("dragon-verde-epico"));
});

// lemon-motor-app-AC-chat lemon-motor-app-AC-4
test("formatHits", () => {
  assert.equal(formatHits([{ path: "a.gd", line: 3, text: "x" }]), "a.gd:3: x");
  assert.equal(formatHits([]), "(sin resultados)");
});
