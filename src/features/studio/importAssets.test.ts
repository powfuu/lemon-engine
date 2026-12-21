import { test } from "node:test";
import assert from "node:assert/strict";
import { discordFileName, discordImageName, importDest, importable, uniqueName } from "./importAssets.ts";

test("Discord drops use safe local image names and preserve existing assets", () => {
  assert.equal(discordImageName("../sprites/niña.png", "image/png"), "niña.png");
  assert.equal(discordImageName("CON.exe", "image/jpeg"), "discord.jpg");
  assert.equal(uniqueName(discordImageName("hero.png", "image/webp"), ["Hero.webp"]), "hero (2).webp");
  assert.throws(() => discordImageName("logo.svg", "image/svg+xml"));
  assert.equal(discordFileName("../clips/intro.mp4"), "intro.mp4");
  assert.equal(discordFileName("CON.pdf"), "archivo.pdf");
  assert.equal(discordFileName("notas"), "notas.bin");
});

// lemon-asset-drop-AC-1
test("uniqueName never overwrites: adds (2), (3)… keeping the extension", () => {
  assert.equal(uniqueName("heroe", []), "heroe");
  assert.equal(uniqueName("heroe", ["heroe"]), "heroe (2)");
  assert.equal(uniqueName("heroe", ["heroe", "heroe (2)"]), "heroe (3)");
  assert.equal(uniqueName("idle.png", ["idle.png"]), "idle (2).png");
  assert.equal(uniqueName("Heroe", ["heroe"]), "Heroe (2)", "case-insensitive (macOS/Windows filesystems)");
});

// lemon-asset-drop-AC-1
test("importable skips system junk, hidden files and Godot-generated data", () => {
  assert.equal(importable("heroe/idle.png"), true);
  assert.equal(importable("heroe/sonidos/salto.ogg"), true);
  for (const p of [".DS_Store", "heroe/.DS_Store", "heroe/Thumbs.db", "heroe/.oculto/x.png", ".godot/x", "heroe/idle.png.import", "heroe/desktop.ini"]) assert.equal(importable(p), false, p);
});

// lemon-asset-drop-AC-1
test("importDest prefers an existing art/ or assets/ folder", () => {
  assert.equal(importDest(["scenes", "art", "scripts"]), "art");
  assert.equal(importDest(["assets"]), "assets");
  assert.equal(importDest(["Art"]), "Art");
  assert.equal(importDest(["scripts"]), "assets");
});
