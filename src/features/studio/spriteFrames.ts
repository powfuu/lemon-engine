/**
 * Read/write Godot 4 SpriteFrames (AnimatedSprite2D animations) in .tres files or embedded
 * in .tscn scenes. Only the `animations = [...]` value and the resources it needs are rewritten;
 * everything else in the file is kept byte-for-byte.
 */

export type Region = [number, number, number, number];
export interface FrameTexture { path: string; region?: Region }
export interface Frame {
  texture: FrameTexture;
  duration: number;
  /** Resource the frame points at in the file; absent for frames created in the editor. */
  ref?: { sub?: string; ext?: string };
}
export interface Animation { name: string; speed: number; loop: boolean; frames: Frame[] }
export interface SpriteFramesDoc {
  animations: Animation[];
  /** ext_resource id → res:// path */
  exts: Record<string, string>;
  /** AtlasTexture sub_resource id → atlas ext id + region */
  atlases: Record<string, { ext: string; region: Region }>;
  /** Snapshot used to leave untouched files byte-identical. */
  original: string;
}

const EXT_RE = /^\[ext_resource ([^\]]*)\]$/gm;
const attr = (s: string, n: string) => new RegExp(`\\b${n}="([^"]*)"`).exec(s)?.[1];

/** Start/end (exclusive) of the `animations = [...]` value inside the SpriteFrames block. */
function animationsSpan(text: string): [number, number] {
  const head = text.startsWith('[gd_resource type="SpriteFrames"') ? text.indexOf("\n[resource]") : text.search(/\[sub_resource type="SpriteFrames"/);
  if (head < 0) throw new Error("El archivo no contiene SpriteFrames");
  const key = text.indexOf("animations = [", head);
  if (key < 0) throw new Error("SpriteFrames sin animaciones");
  const start = key + "animations = ".length;
  let depth = 0;
  let str = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (str) { if (c === "\\") i++; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") { depth--; if (depth === 0) return [start, i + 1]; }
  }
  throw new Error("animations sin cerrar");
}

interface RawFrame { duration: number; texture: { $sub?: string; $ext?: string } }
interface RawAnim { frames: RawFrame[]; loop: boolean; name: string; speed: number }

const toJson = (v: string) =>
  v.replace(/&"/g, '"').replace(/SubResource\("([^"]+)"\)/g, '{"$sub":"$1"}').replace(/ExtResource\("([^"]+)"\)/g, '{"$ext":"$1"}');

export function parseSpriteFrames(text: string): SpriteFramesDoc {
  const exts: Record<string, string> = {};
  for (const m of text.matchAll(EXT_RE)) {
    const id = attr(m[1]!, "id");
    const path = attr(m[1]!, "path");
    if (id && path) exts[id] = path;
  }
  const atlases: SpriteFramesDoc["atlases"] = {};
  for (const m of text.matchAll(/^\[sub_resource type="AtlasTexture" id="([^"]+)"\]\n([\s\S]*?)(?=\n\[|(?![\s\S]))/gm)) {
    const ext = /atlas = ExtResource\("([^"]+)"\)/.exec(m[2]!)?.[1];
    const r = /region = Rect2\(([^)]*)\)/.exec(m[2]!)?.[1]?.split(",").map((n) => Number(n.trim()));
    if (ext && r?.length === 4) atlases[m[1]!] = { ext, region: r as Region };
  }
  const [a, b] = animationsSpan(text);
  const raw = JSON.parse(toJson(text.slice(a, b))) as RawAnim[];
  const animations = raw.map((r) => ({
    name: r.name,
    speed: r.speed,
    loop: r.loop,
    frames: r.frames.map((f): Frame => {
      if (f.texture.$sub) {
        const at = atlases[f.texture.$sub];
        return { texture: { path: at ? exts[at.ext] ?? "" : "", ...(at && { region: at.region }) }, duration: f.duration, ref: { sub: f.texture.$sub } };
      }
      return { texture: { path: exts[f.texture.$ext ?? ""] ?? "" }, duration: f.duration, ref: { ext: f.texture.$ext } };
    }),
  }));
  const doc = { animations, exts, atlases, original: "" };
  doc.original = JSON.stringify(animations);
  return doc;
}

/** Godot writes whole floats as "1.0". */
const num = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));

function serialize(anims: Animation[]): string {
  const frame = (f: Frame) =>
    `{\n"duration": ${num(f.duration)},\n"texture": ${f.ref?.sub ? `SubResource("${f.ref.sub}")` : `ExtResource("${f.ref?.ext}")`}\n}`;
  const anim = (a: Animation) =>
    `{\n"frames": [${a.frames.map(frame).join(", ")}],\n"loop": ${a.loop},\n"name": &${JSON.stringify(a.name)},\n"speed": ${num(a.speed)}\n}`;
  return `[${anims.map(anim).join(", ")}]`;
}

/** Writes the doc back into `text`; returns `text` unchanged when nothing was edited. */
export function writeSpriteFrames(text: string, doc: SpriteFramesDoc): string {
  if (JSON.stringify(doc.animations) === doc.original) return text;
  const newExts: string[] = [];
  const newSubs: string[] = [];
  const extFor = (path: string) => {
    const hit = Object.entries(doc.exts).find(([, p]) => p === path)?.[0];
    if (hit) return hit;
    const id = `lm_${Object.keys(doc.exts).length + 1}_${Math.random().toString(36).slice(2, 7)}`;
    doc.exts[id] = path;
    newExts.push(`[ext_resource type="Texture2D" path="${path}" id="${id}"]`);
    return id;
  };
  for (const a of doc.animations)
    for (const f of a.frames) {
      if (f.ref) continue;
      const ext = extFor(f.texture.path);
      if (!f.texture.region) { f.ref = { ext }; continue; }
      const id = `AtlasTexture_lm${Object.keys(doc.atlases).length + 1}${Math.random().toString(36).slice(2, 6)}`;
      doc.atlases[id] = { ext, region: f.texture.region };
      newSubs.push(`[sub_resource type="AtlasTexture" id="${id}"]\natlas = ExtResource("${ext}")\nregion = Rect2(${f.texture.region.join(", ")})\n`);
      f.ref = { sub: id };
    }
  const [a, b] = animationsSpan(text);
  let out = text.slice(0, a) + serialize(doc.animations) + text.slice(b);
  if (newSubs.length) {
    const at = out.startsWith('[gd_resource type="SpriteFrames"') ? out.indexOf("[resource]") : out.search(/\[sub_resource type="SpriteFrames"/);
    out = out.slice(0, at) + newSubs.join("\n") + "\n" + out.slice(at);
  }
  if (newExts.length) {
    const exts = [...out.matchAll(EXT_RE)];
    const last = exts.at(-1);
    const at = last ? last.index! + last[0].length + 1 : out.indexOf("\n") + 1;
    out = out.slice(0, at) + (last ? "" : "\n") + newExts.join("\n") + "\n" + out.slice(at);
  }
  const added = newExts.length + newSubs.length;
  if (added) out = out.replace(/load_steps=(\d+)/, (_, n: string) => `load_steps=${Number(n) + added}`);
  return out;
}

/** Cuts a spritesheet into cells, row by row. */
export function sliceGrid(img: { w: number; h: number }, g: { cols: number; rows: number; margin?: number; sep?: number }): Region[] {
  const m = g.margin ?? 0;
  const s = g.sep ?? 0;
  const cw = Math.floor((img.w - 2 * m - s * (g.cols - 1)) / g.cols);
  const ch = Math.floor((img.h - 2 * m - s * (g.rows - 1)) / g.rows);
  const out: Region[] = [];
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) out.push([m + c * (cw + s), m + r * (ch + s), cw, ch]);
  return out;
}

/** Adds (or replaces) an animation made of grid cells of one sheet. */
export function addSheetAnimation(doc: SpriteFramesDoc, name: string, path: string, regions: Region[], speed = 10): Animation {
  const anim: Animation = { name, speed, loop: true, frames: regions.map((region) => ({ texture: { path, region }, duration: 1 })) };
  doc.animations = [...doc.animations.filter((a) => a.name !== name), anim];
  return anim;
}

/** New empty SpriteFrames resource file. */
export const NEW_SPRITE_FRAMES = `[gd_resource type="SpriteFrames" format=3]

[resource]
animations = [{
"frames": [],
"loop": true,
"name": &"default",
"speed": 5.0
}]
`;

/** Best-guess grid for a sheet of square cells: the largest cell giving ≥4 columns, else ≥2 frames. */
export function guessGrid(img: { w: number; h: number }): { cols: number; rows: number } {
  const sizes: number[] = [];
  for (let s = Math.min(img.w, img.h); s >= 16; s--) if (img.w % s === 0 && img.h % s === 0) sizes.push(s);
  const s = sizes.find((x) => img.w / x >= 4) ?? sizes.find((x) => (img.w / x) * (img.h / x) >= 2);
  return s ? { cols: img.w / s, rows: img.h / s } : { cols: 1, rows: 1 };
}

/** Splits row-major grid cells into rows: on most sheets each row is one animation (idle, walk…). */
export const splitRows = (cells: Region[], cols: number): Region[][] =>
  Array.from({ length: Math.ceil(cells.length / cols) }, (_, r) => cells.slice(r * cols, r * cols + cols));

export interface SpriteLayout {
  /** Frames per row: equal-size cells per row, each bounded by the gaps around its figure. */
  rows: Region[][];
}

/** [start, end) spans where `ink` is above `low`; gaps shorter than `minGap` don't split. */
function spans(ink: ArrayLike<number>, from: number, to: number, low: number, minGap: number): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  let lastInk = -1;
  for (let i = from; i < to; i++) {
    if (ink[i]! > low) {
      if (start < 0) start = i;
      else if (i - lastInk - 1 >= minGap) { out.push([start, lastInk + 1]); start = i; }
      lastInk = i;
    }
  }
  if (start >= 0) out.push([start, lastInk + 1]);
  return out;
}

const mean = (ink: ArrayLike<number>, from: number, to: number) => {
  let t = 0, n = 0;
  for (let i = from; i < to; i++) if (ink[i]) { t += ink[i]!; n++; }
  return n ? t / n : 0;
};
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;

/** Joins slivers (detached weapon, wing tip) to their nearest neighbour and splits two touching figures. */
function tidy(segs: [number, number][], ink: ArrayLike<number>): [number, number][] {
  if (segs.length < 2) return segs;
  const med = median(segs.map(([a, b]) => b - a));
  const out = segs.map((s) => [...s] as [number, number]);
  for (let i = 0; i < out.length; ) {
    const [a, b] = out[i]!;
    if (b - a >= med * 0.35 || out.length < 2) { i++; continue; }
    const left = i > 0 ? a - out[i - 1]![1] : Infinity;
    const right = i < out.length - 1 ? out[i + 1]![0] - b : Infinity;
    if (left <= right) { out[i - 1]![1] = b; out.splice(i, 1); }
    else { out[i + 1]![0] = a; out.splice(i, 1); }
  }
  const med2 = median(out.map(([a, b]) => b - a));
  const avg = mean(ink, out[0]![0], out.at(-1)![1]);
  const res: [number, number][] = [];
  for (const [a, b] of out) {
    const k = Math.round((b - a) / med2);
    if (out.length < 2 || k < 2 || (b - a) / med2 < 1.8) { res.push([a, b]); continue; }
    // Two touching figures: split only at a real seam (much less ink than usual) near each expected boundary.
    const cuts: number[] = [];
    for (let j = 1; j < k; j++) {
      const at = Math.round(a + ((b - a) * j) / k);
      let cut = at;
      for (let d = -Math.round(med2 * 0.25); d <= Math.round(med2 * 0.25); d++) if (ink[at + d]! < ink[cut]!) cut = at + d;
      if (ink[cut]! < avg * 0.4) cuts.push(cut);
    }
    let st = a;
    for (const c of cuts) { res.push([st, c]); st = c; }
    res.push([st, b]);
  }
  return res;
}

/** Merges the narrowest segment into its closest neighbour until `n` remain (extra pieces in a row). */
function mergeTo(segs: [number, number][], n: number): [number, number][] {
  const out = segs.map((x) => [...x] as [number, number]);
  while (out.length > n) {
    let i = 0;
    out.forEach(([a, b], j) => { if (b - a < out[i]![1] - out[i]![0]) i = j; });
    const [a, b] = out[i]!;
    const left = i > 0 ? a - out[i - 1]![1] : Infinity;
    const right = i < out.length - 1 ? out[i + 1]![0] - b : Infinity;
    if (left <= right) out[i - 1]![1] = b;
    else out[i + 1]![0] = a;
    out.splice(i, 1);
  }
  return out;
}

/** Cell bounds from spans: each reaches halfway into the gaps around it. */
const bounds = (segs: [number, number][], size: number): [number, number][] =>
  segs.map(([a, b], i) => [i ? Math.round((segs[i - 1]![1] + a) / 2) : 0, i < segs.length - 1 ? Math.round((b + segs[i + 1]![0]) / 2) : size]);

/**
 * Works out the frames of a sprite image (`mask[i]` = visible pixel). Rows are split at horizontal
 * gaps, frames at vertical gaps inside each row; slivers join their figure and touching figures are
 * split. Every cell reaches halfway into its surrounding gaps and all cells of a row share one size,
 * so hand-made or AI sheets with uneven spacing play without jitter and no figure is cut.
 */
export function layoutSprites(mask: Uint8Array, w: number, h: number): SpriteLayout {
  const rowInk = new Uint32Array(h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) rowInk[y]!++;
  const gap = Math.max(2, Math.round(Math.min(w, h) * 0.004));
  const bands = tidy(spans(rowInk, 0, h, Math.max(0, mean(rowInk, 0, h) * 0.03), gap), rowInk);
  const ys = bounds(bands, h);
  const perRow = ys.map(([y0, y1]) => {
    const colInk = new Uint32Array(w);
    for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) colInk[x]!++;
    return tidy(spans(colInk, 0, w, Math.max(0, mean(colInk, 0, w) * 0.03), gap), colInk);
  });
  // Sheets keep one frame count per row: when most rows agree, a row with extra pieces follows them.
  const counts = perRow.map((r) => r.length);
  const mode = median(counts);
  const agree = counts.filter((c) => c === mode).length;
  return {
    rows: ys.map(([y0, y1], ri) => {
      const segs = perRow.length >= 3 && agree * 2 > perRow.length && counts[ri]! > mode ? mergeTo(perRow[ri]!, mode) : perRow[ri]!;
      const xs = bounds(segs, w);
      const W = Math.max(...xs.map(([a, b]) => b - a));
      return xs.map(([a, b]): Region => [Math.max(0, Math.min(w - W, Math.round((a + b) / 2 - W / 2))), y0, W, y1 - y0]);
    }).filter((r) => r.length),
  };
}

export function gifResource(sheet: { regions: Region[]; delays: number[] }, path: string) {
  if (/["\\\r\n]/.test(path)) throw new Error("Renombra el GIF para usarlo en Godot");
  const doc = parseSpriteFrames(NEW_SPRITE_FRAMES);
  const anim = addSheetAnimation(doc, "default", "res://" + path, sheet.regions, 100);
  anim.frames.forEach((f, i) => { f.duration = sheet.delays[i]! / 10; });
  return writeSpriteFrames(NEW_SPRITE_FRAMES, doc);
}
