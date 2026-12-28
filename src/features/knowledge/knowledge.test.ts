import { test } from "node:test";
import assert from "node:assert/strict";
import { batchPrompt, batches, isVideoUrl, knowledgeBlock, learnedPath, parseItem, refsPath, studyOrder, synthesisPrompt, textStudyPrompt, type KnowledgeEntry } from "./knowledge.ts";

const entry = (p: Partial<KnowledgeEntry>): KnowledgeEntry => ({
  id: "kabc123", title: "Pelea anime", kind: "video", aspects: ["style", "animation"], notes: "", files: [], enabled: true, createdAt: 1, learned: "", ...p,
});

test("knowledge block: empty when nothing is active", () => {
  assert.equal(knowledgeBlock([]), "");
  assert.equal(knowledgeBlock([entry({ enabled: false, learned: "x" })]), "");
});

test("knowledge block: lessons, notes, style frames and bursts of active references only", () => {
  const b = knowledgeBlock([
    entry({ learned: "Smears de 2 fotogramas en cada golpe", notes: "No copies la paleta", files: ["scene_01.jpg", "burst_01_t3s.jpg"], refs: ["scene_01.jpg"] }),
    entry({ id: "kzzz999", title: "Oculta", enabled: false, learned: "NO" }),
  ]);
  assert.match(b, /Intelligent Plus/);
  assert.match(b, /Smears de 2 fotogramas/);
  assert.match(b, /No copies la paleta/);
  assert.match(b, /Estilo de arte, Animaciones/);
  assert.match(b, /Imágenes de referencia de estilo.*kabc123\/scene_01\.jpg/);
  assert.match(b, /Ráfagas.*burst_01_t3s\.jpg/);
  assert.match(b, /lemon-image/);
  assert.doesNotMatch(b, /Oculta/);
});

test("knowledge block: long lessons are cut and point to the full file", () => {
  const b = knowledgeBlock([entry({ learned: "x".repeat(20000) })]);
  assert.ok(b.length < 9000);
  assert.ok(b.includes(learnedPath("kabc123")));
});

test("video links are told apart from pages", () => {
  for (const u of ["https://www.youtube.com/watch?v=AA8rFTdGY8Y", "https://youtu.be/x", "https://vimeo.com/123", "https://x.com/a/status/1", "https://cdn.site.com/clip.MP4"]) assert.ok(isVideoUrl(u), u);
  for (const u of ["https://www.artstation.com/artwork/abc", "https://wiki.example.org/Guilty_Gear", "https://www.youtube.com/@canal", "no es url"]) assert.ok(!isVideoUrl(u), u);
});

test("study order and batches: sheet, bursts, scenes, web images; never non-images", () => {
  const order = studyOrder(["web_01.png", "scene_02.jpg", "page.md", "burst_01_t1s.jpg", "sheet.jpg", "scene_01.jpg", "img_01_a.png"]);
  assert.deepEqual(order, ["sheet.jpg", "burst_01_t1s.jpg", "scene_01.jpg", "scene_02.jpg", "web_01.png", "img_01_a.png"]);
  assert.deepEqual(batches(["a", "b", "c", "d", "e"], 2), [["a", "b"], ["c", "d"], ["e"]]);
});

test("batch and synthesis prompts name the material and the outputs", () => {
  const e = entry({ files: ["scene_01.jpg", "page.md"], url: "https://example.com/v", notes: "solo el timing", stats: { scenes: 12, bursts: 3, duration: 95 } });
  const first = batchPrompt(e, ["scene_01.jpg"], 0, 2);
  assert.match(first, /lote 1 de 2/);
  assert.match(first, /kabc123\/scene_01\.jpg/);
  assert.match(first, /solo el timing/);
  assert.match(first, /12 escenas/);
  assert.match(first, /page\.md/);
  assert.match(first, /study_notes\.md/);
  const syn = synthesisPrompt(e, ["scene_01.jpg"]);
  assert.ok(syn.includes(learnedPath("kabc123")));
  assert.ok(syn.includes(refsPath("kabc123")));
  assert.match(syn, /Prompt base/);
  assert.match(textStudyPrompt(entry({ kind: "game", title: "Hollow Knight" })), /INVESTIGA/);
});

test("parseItem keeps only refs that are real files of the reference", () => {
  const it = parseItem({ id: "kabc123", title: "x", files: ["a.jpg", "../b.jpg"], refs: ["a.jpg", "missing.jpg", "../b.jpg"], stats: { scenes: 3, bursts: "no" } })!;
  assert.deepEqual(it.files, ["a.jpg"]);
  assert.deepEqual(it.refs, ["a.jpg"]);
  assert.equal(it.stats?.scenes, 3);
  assert.equal(it.stats?.bursts, undefined);
});
