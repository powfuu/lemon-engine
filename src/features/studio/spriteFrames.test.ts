import { test } from "node:test";
import assert from "node:assert/strict";
import { gifResource, addSheetAnimation, guessGrid, layoutSprites, parseSpriteFrames, sliceGrid, splitRows, writeSpriteFrames } from "./spriteFrames.ts";

const TRES = `[gd_resource type="SpriteFrames" load_steps=4 format=3 uid="uid://abc"]

[ext_resource type="Texture2D" uid="uid://t1" path="res://art/hero.png" id="1_hero"]

[sub_resource type="AtlasTexture" id="AtlasTexture_a"]
atlas = ExtResource("1_hero")
region = Rect2(0, 0, 32, 32)

[sub_resource type="AtlasTexture" id="AtlasTexture_b"]
atlas = ExtResource("1_hero")
region = Rect2(32, 0, 32, 32)

[resource]
animations = [{
"frames": [{
"duration": 1.0,
"texture": SubResource("AtlasTexture_a")
}, {
"duration": 2.0,
"texture": SubResource("AtlasTexture_b")
}],
"loop": true,
"name": &"idle",
"speed": 8.0
}, {
"frames": [{
"duration": 1.0,
"texture": ExtResource("1_hero")
}],
"loop": false,
"name": &"hit",
"speed": 5.0
}]
`;

const TSCN = `[gd_scene load_steps=3 format=3]

[ext_resource type="Texture2D" path="res://art/hero.png" id="1"]

[sub_resource type="SpriteFrames" id="SpriteFrames_x"]
animations = [{
"frames": [{
"duration": 1.0,
"texture": ExtResource("1")
}],
"loop": true,
"name": &"default",
"speed": 5.0
}]

[node name="Hero" type="AnimatedSprite2D"]
sprite_frames = SubResource("SpriteFrames_x")
`;

// lemon-game-studio-AC-4
test("parses SpriteFrames from .tres: textures, atlas regions, timing", () => {
  const d = parseSpriteFrames(TRES);
  assert.deepEqual(d.animations.map((a) => [a.name, a.speed, a.loop, a.frames.length]), [["idle", 8, true, 2], ["hit", 5, false, 1]]);
  assert.deepEqual(d.animations[0]!.frames[1], { texture: { path: "res://art/hero.png", region: [32, 0, 32, 32] }, duration: 2, ref: { sub: "AtlasTexture_b" } });
  assert.deepEqual(d.animations[1]!.frames[0]!.texture, { path: "res://art/hero.png" });
});

// lemon-game-studio-AC-4
test("edits round-trip: speed/loop/order change rewrites only the animations value", () => {
  const d = parseSpriteFrames(TRES);
  const idle = d.animations[0]!;
  idle.speed = 12;
  idle.loop = false;
  idle.frames.reverse();
  const out = writeSpriteFrames(TRES, d);
  const again = parseSpriteFrames(out);
  assert.deepEqual(again.animations[0]!.frames.map((f) => f.texture.region?.[0]), [32, 0]);
  assert.equal(again.animations[0]!.speed, 12);
  assert.equal(again.animations[0]!.loop, false);
  assert.ok(out.startsWith('[gd_resource type="SpriteFrames"'));
  assert.ok(out.includes('[sub_resource type="AtlasTexture" id="AtlasTexture_a"]'));
  assert.ok(out.includes('"name": &"idle"'));
  assert.equal(writeSpriteFrames(TRES, parseSpriteFrames(TRES)), TRES);
});

// lemon-game-studio-AC-4
test("parses and writes SpriteFrames embedded in a .tscn", () => {
  const d = parseSpriteFrames(TSCN);
  assert.equal(d.animations[0]!.name, "default");
  d.animations[0]!.speed = 10;
  const out = writeSpriteFrames(TSCN, d);
  assert.ok(out.includes('"speed": 10.0'));
  assert.ok(out.includes('[node name="Hero" type="AnimatedSprite2D"]'));
});

// lemon-game-studio-AC-5
test("sliceGrid cuts a sheet row by row with margin and separation", () => {
  assert.deepEqual(sliceGrid({ w: 64, h: 32 }, { cols: 2, rows: 1 }), [[0, 0, 32, 32], [32, 0, 32, 32]]);
  assert.deepEqual(sliceGrid({ w: 70, h: 36 }, { cols: 2, rows: 1, margin: 2, sep: 2 }), [[2, 2, 32, 32], [36, 2, 32, 32]]);
  assert.equal(sliceGrid({ w: 96, h: 64 }, { cols: 3, rows: 2 }).length, 6);
});

// lemon-game-studio-AC-5
test("addSheetAnimation creates AtlasTextures + a new animation that writes back", () => {
  const d = parseSpriteFrames(TRES);
  addSheetAnimation(d, "run", "res://art/run.png", sliceGrid({ w: 64, h: 32 }, { cols: 2, rows: 1 }), 10);
  const out = writeSpriteFrames(TRES, d);
  assert.ok(out.includes('path="res://art/run.png"'));
  const again = parseSpriteFrames(out);
  const run = again.animations.find((a) => a.name === "run")!;
  assert.deepEqual(run.frames.map((f) => f.texture), [{ path: "res://art/run.png", region: [0, 0, 32, 32] }, { path: "res://art/run.png", region: [32, 0, 32, 32] }]);
  assert.equal(run.speed, 10);
});

// lemon-game-studio-AC-5
test("guessGrid finds square cells of a typical sheet", () => {
  assert.deepEqual(guessGrid({ w: 1024, h: 1536 }), { cols: 4, rows: 6 });
  assert.deepEqual(guessGrid({ w: 256, h: 32 }), { cols: 8, rows: 1 });
  assert.deepEqual(guessGrid({ w: 300, h: 200 }), { cols: 6, rows: 4 });
  assert.deepEqual(guessGrid({ w: 301, h: 199 }), { cols: 1, rows: 1 });
});

// lemon-game-studio-AC-5
test("splitRows groups grid cells into one animation per row", () => {
  const cells = sliceGrid({ w: 64, h: 64 }, { cols: 2, rows: 2 });
  assert.deepEqual(splitRows(cells, 2), [[[0, 0, 32, 32], [32, 0, 32, 32]], [[0, 32, 32, 32], [32, 32, 32, 32]]]);
  assert.deepEqual(splitRows(cells, 4).length, 1);
});

// lemon-game-studio-AC-5
test("layoutSprites joins detached pieces, groups rows and never cuts a figure", () => {
  const w = 120, h = 80;
  const m = new Uint8Array(w * h);
  const box = (x: number, y: number, bw: number, bh: number) => { for (let j = y; j < y + bh; j++) for (let i = x; i < x + bw; i++) m[j * w + i] = 1; };
  // Row 1: 3 figures, the first with a detached weapon 12px away; row 2: 2 figures, offset like AI sheets.
  box(2, 2, 18, 30); box(32, 8, 4, 6); box(48, 4, 26, 28); box(90, 2, 20, 30);
  box(5, 45, 20, 30); box(70, 46, 22, 30);
  const { rows } = layoutSprites(m, w, h);
  assert.deepEqual(rows.map((r) => r.length), [3, 2]);
  assert.ok(rows.every((r) => r.every((c) => c[2] === r[0]![2] && c[3] === r[0]![3])), "equal cells per row");
  const [x, y, cw, ch] = rows[0]![0]!;
  assert.ok(x <= 2 && x + cw >= 36 && y <= 2 && y + ch >= 32, "figure + weapon inside the first cell");
  // A single illustration is one frame.
  const one = new Uint8Array(w * h); one.fill(1, 10 * w, 60 * w);
  assert.deepEqual(layoutSprites(one, w, h).rows.map((r) => r.length), [1]);
});

// lemon-game-studio-AC-5
test("layoutSprites splits two touching figures and keeps each figure inside its cell", () => {
  const w = 200, h = 50;
  const m = new Uint8Array(w * h);
  const box = (x: number, bw: number) => { for (let j = 5; j < 45; j++) for (let i = x; i < x + bw; i++) m[j * w + i] = 1; };
  box(5, 30); box(60, 30); box(90, 30); box(150, 30); // 2nd and 3rd touch at x=90
  for (let j = 5; j < 45; j++) m[j * w + 90] = j % 3 ? 0 : 1; // thin seam where they touch
  const { rows } = layoutSprites(m, w, h);
  assert.equal(rows[0]!.length, 4);
  const figs = [5, 60, 90, 150];
  rows[0]!.forEach(([x, , cw], i) => assert.ok(x <= figs[i]! + 1 && x + cw >= figs[i]! + 29, `figure ${i} inside`));
});

test("GIF atlas retains individual frame timing in Godot", () => {
  const text = gifResource({ regions: [[0, 0, 4, 4], [4, 0, 4, 4]], delays: [30, 120] }, "art/walk.png");
  const [anim] = parseSpriteFrames(text).animations;
  assert.equal(anim.name, "default");
  assert.deepEqual(anim.frames.map(f => f.duration / anim.speed), [0.03, 0.12]);
  assert.deepEqual(anim.frames[1].texture, { path: "res://art/walk.png", region: [4, 0, 4, 4] });
});
