import { test } from "node:test";
import assert from "node:assert/strict";
import { soundSlug, parseMeta, withLoop, soundDir, SOUND_DOC_KIND } from "./spec.ts";

// sound-generator-tab-AC-1
test("the sound tab identity and folder layout the tab registers under", () => {
  // uiStore registers the tab as { kind: SOUND_DOC_KIND }; docKey returns this literal (build + manual verified).
  assert.equal(SOUND_DOC_KIND, "sound");
  assert.equal(soundDir("menu-theme"), ".lemon/sounds/menu-theme");
});

// sound-generator-tab-AC-2
test("soundSlug is kebab-case and unique against existing slugs", () => {
  assert.equal(soundSlug("Música del Menú", []), "musica-del-menu");
  assert.equal(soundSlug("Música del Menú", ["musica-del-menu"]), "musica-del-menu-2");
  assert.equal(soundSlug("  ", ["sonido"]), "sonido-2");
});

// sound-generator-tab-AC-3
test("parseMeta reads title/file/part/loop and withLoop sets/clears the loop", () => {
  const m = parseMeta({ title: "Menú", file: "audio.wav", part: "menu", loop: { start: 1, end: 4 } });
  assert.equal(m.title, "Menú");
  assert.equal(m.file, "audio.wav");
  assert.equal(m.part, "menu");
  assert.deepEqual(m.loop, { start: 1, end: 4 });

  const set = withLoop(m, 2, 6);
  assert.deepEqual(set.loop, { start: 2, end: 6 });
  assert.deepEqual(m.loop, { start: 1, end: 4 }, "original not mutated");

  const cleared = withLoop(m, null);
  assert.equal(cleared.loop, undefined);
});

// sound-generator-tab-AC-3
test("parseMeta tolerates garbage with sane defaults", () => {
  const m = parseMeta(null);
  assert.equal(typeof m.title, "string");
  assert.equal(typeof m.file, "string");
  assert.equal(m.loop, undefined);
});

