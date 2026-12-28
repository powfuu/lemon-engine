import { test } from "node:test";
import assert from "node:assert/strict";
import { knowledgeBlock, studyPrompt, learnedPath, type KnowledgeEntry } from "./knowledge.ts";

const entry = (p: Partial<KnowledgeEntry>): KnowledgeEntry => ({
  id: "kabc123", title: "Pelea anime", kind: "video", aspects: ["style", "animation"], notes: "", files: [], enabled: true, createdAt: 1, learned: "", ...p,
});

test("knowledge block: empty when nothing is active", () => {
  assert.equal(knowledgeBlock([]), "");
  assert.equal(knowledgeBlock([entry({ enabled: false, learned: "x" })]), "");
});

test("knowledge block: carries lessons, notes, aspects and material of active references", () => {
  const b = knowledgeBlock([entry({ learned: "Smears de 2 fotogramas en cada golpe", notes: "No copies la paleta", files: ["sheet_a.jpg"] }), entry({ id: "kzzz999", title: "Oculta", enabled: false, learned: "NO" })]);
  assert.match(b, /Intelligent Plus/);
  assert.match(b, /Smears de 2 fotogramas/);
  assert.match(b, /No copies la paleta/);
  assert.match(b, /Estilo de arte, Animaciones/);
  assert.match(b, /\.lemon\/knowledge\/kabc123\/sheet_a\.jpg/);
  assert.doesNotMatch(b, /Oculta/);
});

test("knowledge block: long lessons are cut and point to the full file", () => {
  const b = knowledgeBlock([entry({ learned: "x".repeat(10000) })]);
  assert.ok(b.length < 5000);
  assert.ok(b.includes(learnedPath("kabc123")));
});

test("study prompt: names the reference, its material and where to write", () => {
  const p = studyPrompt(entry({ files: ["f01.jpg"], url: "https://example.com/v", notes: "solo el timing" }));
  assert.match(p, /Pelea anime/);
  assert.match(p, /\.lemon\/knowledge\/kabc123\/f01\.jpg/);
  assert.match(p, /https:\/\/example\.com\/v/);
  assert.match(p, /solo el timing/);
  assert.ok(p.includes(learnedPath("kabc123")));
});
