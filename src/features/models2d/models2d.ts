/** 2D character tab state: the project's characters, their sheet builds and the chat of each one.
 *  Mirrors the 3D tab but with no Blender: the chosen agent draws the angles with lemon-image and the
 *  studio assembles the turnaround sheets (`char2d_sheet` / `lemon-2d sheet`). */
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { fs, type Roots } from "../../services/workspace";
import { persistOptions } from "../../stores/persist";
import { toast } from "../../stores/toastStore";
import { useChats } from "../chat/chatStore";
import type { Engine } from "../chat/effort";
import {
  animDir, animSlug, batchPrompt, charDir, charSlug, modifySetPrompt, refsDir, sources,
  type Char2D, type Source2D, type View,
} from "./spec2d";

export interface SheetResult { slug: string; cell: [number, number]; frames: number; missing: number[]; layouts: string[]; animations: string[] }

interface State {
  items: Record<string, Char2D[]>;
  /** Characters whose sheet is being assembled right now. */
  building: Record<string, boolean>;
  sheet: Record<string, SheetResult>;
  selected: Record<string, string>;
  /** `root::slug` → chat that works on that character. */
  chats: Record<string, string>;
  sideWidth: number;
  /** Engine and effort last chosen for a new character (same keys as a chat's). */
  ai: { engine?: Engine; efforts: Record<string, string> };
}

export const useChars = create<State>()(
  persist((): State => ({ items: {}, building: {}, sheet: {}, selected: {}, chats: {}, sideWidth: 380, ai: { efforts: {} } }), {
    ...persistOptions,
    name: "lemon.models2d",
    partialize: ({ selected, chats, sideWidth, ai }) => ({ selected, chats, sideWidth, ai }),
  }),
);

export const keyOf = (root: string, slug: string) => `${root}::${slug}`;
const game = (root: string): Roots => ({ game: root, studio: null });
const omit = <T,>(r: Record<string, T>, k: string) => { const { [k]: _, ...rest } = r; return rest; };

export async function loadChars(root: string): Promise<Char2D[]> {
  const list = await invoke<Char2D[]>("char2d_list", { root });
  if (JSON.stringify(useChars.getState().items[root]) !== JSON.stringify(list)) useChars.setState((s) => ({ items: { ...s.items, [root]: list } }));
  return list;
}

export const selectChar = (root: string, slug: string) => useChars.setState((s) => ({ selected: { ...s.selected, [root]: slug } }));

/** Assembles the turnaround sheets from whatever angles exist. No AI involved. */
export async function buildSheet(root: string, slug: string): Promise<SheetResult | null> {
  const key = keyOf(root, slug);
  if (useChars.getState().building[key]) return null;
  useChars.setState((s) => ({ building: { ...s.building, [key]: true } }));
  try {
    const r = await invoke<SheetResult>("char2d_sheet", { root, slug });
    useChars.setState((s) => ({ sheet: { ...s.sheet, [key]: r } }));
    if (r.missing.length) toast({ kind: "info", title: "Hoja montada con huecos", detail: `Faltan ángulos: ${r.missing.map((g) => `${g}°`).join(", ")}` });
    return r;
  } catch (e) {
    toast({ kind: "error", title: "No se montó la hoja", detail: String(e).replace(/^Error: /, "") });
    return null;
  } finally {
    useChars.setState((s) => ({ building: omit(s.building, key) }));
    await loadChars(root).catch(() => undefined);
  }
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export async function projectSources(root: string): Promise<Source2D[]> {
  const [files, chars] = await Promise.all([invoke<string[]>("project_files", { root }), loadChars(root)]);
  return sources(files, chars);
}

export function checkUpload(file: File): string {
  const ext = EXT[file.type];
  if (!ext) throw new Error("Usa una imagen (PNG, JPG o WebP)");
  if (file.size > 64 * 1024 * 1024) throw new Error("La imagen supera los 64 MB");
  return ext;
}

async function readUpload(file: File): Promise<{ ext: string; b64: string }> {
  const ext = checkUpload(file);
  const b64 = await new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => no(new Error("No se pudo leer el archivo"));
    r.readAsDataURL(file);
  });
  return { ext, b64 };
}

/** Saves a reference image (uploaded or copied from the project). */
export async function setReference(root: string, slug: string, from: File | Source2D, current: readonly string[]): Promise<string> {
  const { ext, b64 } = from instanceof File ? await readUpload(from) : { ext: from.path.split(".").pop()!.toLowerCase(), b64: await fs.readBase64(game(root), from.path) };
  let n = 1;
  while (current.some((f) => f.startsWith(`ref${n}.`))) n++;
  const name = `ref${n}.${ext}`;
  await fs.writeBase64(game(root), `${refsDir(slug)}/${name}`, b64);
  return name;
}

export async function removeReference(root: string, slug: string, name: string): Promise<void> {
  await fs.remove(game(root), `${refsDir(slug)}/${name}`);
}

/** The character's own chat (created the first time), using the agents' engine system. */
export function charChat(root: string, slug: string, ai?: { engine?: Engine; efforts: Record<string, string> }): string {
  const key = keyOf(root, slug);
  const chats = useChats.getState();
  let id = useChars.getState().chats[key];
  if (!id || !chats.threads[id]) {
    id = chats.newThread(root, "sprites", { title: `2D · ${slug}`, model: slug });
    ai ??= useChars.getState().ai;
    const created = id;
    useChars.setState((s) => ({ chats: { ...s.chats, [key]: created } }));
  }
  if (ai) {
    if (ai.engine) chats.setEngine(id, ai.engine);
    for (const [k, v] of Object.entries(ai.efforts)) chats.setEffort(id, k, v);
  }
  if (!chats.threads[id]?.model) chats.setModel(id, slug);
  return id;
}

export function askChar(root: string, slug: string, text: string) {
  void useChats.getState().send(charChat(root, slug), text, []);
}

export interface NewChar { name: string; description: string; engine: Engine; efforts: Record<string, string>; base?: Source2D; refs: { from: File | Source2D }[]; preserve: boolean; turnaround: boolean; anims: string[]; view: View }

/** Top opaque colours of the image (hex), most frequent first, so generations keep the exact palette. */
function extractPalette(ctx: CanvasRenderingContext2D, w: number, h: number): string[] {
  const { data } = ctx.getImageData(0, 0, w, h);
  const counts = new Map<number, number>();
  const step = Math.max(1, Math.floor((w * h) / 50000)); // sample ~50k pixels
  for (let i = 0; i < w * h; i += step) {
    const o = i * 4;
    if ((data[o + 3] ?? 0) < 200) continue; // skip transparent
    const key = ((data[o]! & 0xf0) << 16) | ((data[o + 1]! & 0xf0) << 8) | (data[o + 2]! & 0xf0);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
    .map(([k]) => `#${hex((k >> 16) & 0xff)}${hex((k >> 8) & 0xff)}${hex(k & 0xff)}`);
}

/** Reads a project image as a PNG base64 (so it lands as a real angle) and its palette. */
async function analyzeBase(root: string, s: Source2D): Promise<{ png: string; palette: string[] }> {
  const ext = (s.thumb ?? s.path).split(".").pop()!.toLowerCase();
  const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
  const b64 = await fs.readBase64(game(root), s.thumb ?? s.path);
  return await new Promise((ok, no) => {
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement("canvas");
      cv.width = img.naturalWidth; cv.height = img.naturalHeight;
      const ctx = cv.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      ok({ png: cv.toDataURL("image/webp").split(",")[1] ?? "", palette: extractPalette(ctx, cv.width, cv.height) });
    };
    img.onerror = () => no(new Error("No se pudo leer la imagen base"));
    img.src = `data:${mime};base64,${b64}`;
  });
}

/** Scaffolds the character folder, applies references and hands the turnaround to the chosen agent. */
export async function createChar(root: string, n: NewChar): Promise<string> {
  const slug = charSlug(n.name, (await loadChars(root)).map((c) => c.slug));
  for (const r of n.refs) if (r.from instanceof File) checkUpload(r.from); // before anything is created
  await fs.write(game(root), "personajes2d/.gdignore", "").catch(() => undefined);
  const name = n.name.trim() || slug;
  let palette: string[] = [];
  let baseRef: { path: string } | undefined;
  if (n.base?.slug) {
    await invoke("char2d_duplicate", { root, slug: n.base.slug, to: slug });
    palette = await readPalette(root, n.base.slug);
  } else if (n.base?.image) {
    // The original is a REFERENCE (kept at its native size). The agent detects which of the 9 angles it
    // is and draws the whole grid from it, so every view shares the same size, proportions and palette.
    const { png, palette: pal } = await analyzeBase(root, n.base);
    palette = pal;
    await fs.writeBase64(game(root), `${refsDir(slug)}/original.webp`, png);
    await fs.write(game(root), `${charDir(slug)}/paleta.json`, JSON.stringify(palette));
    baseRef = { path: `${refsDir(slug)}/original.webp` };
  } else {
    await fs.write(game(root), `${charDir(slug)}/individuales/.keep`, "");
  }
  const refs: string[] = [];
  for (const r of n.refs) refs.push(await setReference(root, slug, r.from, refs));
  for (const a of n.anims) await fs.write(game(root), `${animDir(slug, animSlug(a))}/.keep`, "");
  await loadChars(root);
  selectChar(root, slug);
  const id = charChat(root, slug, n);
  void useChats.getState().send(id, batchPrompt(slug, name, {
    turnaround: n.turnaround ? { from: n.base?.slug ? undefined : baseRef, keepFront: false } : null,
    anims: n.anims, description: n.description, refs, preserve: n.preserve, palette, view: n.view,
  }), []);
  return slug;
}

/** The palette saved for a character (sampled from its original), if any. */
async function readPalette(root: string, slug: string): Promise<string[]> {
  return fs.read(game(root), `${charDir(slug)}/paleta.json`).then((r) => JSON.parse(r.text) as string[], () => []);
}

export interface GenerateMore { anims: string[]; redoAngles: boolean; description: string; engine: Engine; efforts: Record<string, string>; preserve: boolean; refs: (File | Source2D)[]; view: View }

/** From an existing character: generate more animations (and optionally redo the angles) on top of it. */
export async function generateMore(root: string, slug: string, g: GenerateMore): Promise<void> {
  const name = (await loadChars(root)).find((c) => c.slug === slug)?.name ?? slug;
  for (const a of g.anims) await fs.write(game(root), `${animDir(slug, animSlug(a))}/.keep`, "");
  const refs: string[] = [];
  for (const r of g.refs) refs.push(await setReference(root, slug, r, refs));
  await loadChars(root);
  const id = charChat(root, slug, { engine: g.engine, efforts: g.efforts });
  void useChats.getState().send(id, batchPrompt(slug, name, {
    turnaround: g.redoAngles ? { from: { path: "", slug } } : null,
    anims: g.anims, description: g.description, refs, preserve: g.preserve, palette: await readPalette(root, slug), view: g.view,
  }), []);
}

export async function duplicateChar(root: string, slug: string): Promise<void> {
  const to = charSlug(slug, (await loadChars(root)).map((c) => c.slug));
  await invoke("char2d_duplicate", { root, slug, to });
  await loadChars(root);
  selectChar(root, to);
}

export async function trashChar(root: string, slug: string): Promise<void> {
  await invoke("char2d_trash", { root, slug });
  const key = keyOf(root, slug);
  const chat = useChars.getState().chats[key];
  if (chat) useChats.getState().remove(chat);
  useChars.setState((s) => ({ chats: omit(s.chats, key), sheet: omit(s.sheet, key) }));
  await loadChars(root);
}

/** Builds the sheets and places the character, organised, into the game (assets/sprites/<slug>/). */
export async function placeChar(root: string, slug: string): Promise<string> {
  const dest = await invoke<string>("char2d_place", { root, slug });
  await loadChars(root);
  return dest;
}

/** Modify one set (the turnaround or an animation) of an existing character, using its current frames. */
export async function modifySet(root: string, slug: string, set: string, o: { description: string; engine: Engine; efforts: Record<string, string>; refs: (File | Source2D)[]; view: View }): Promise<void> {
  const name = (await loadChars(root)).find((c) => c.slug === slug)?.name ?? slug;
  const refs: string[] = [];
  for (const r of o.refs) refs.push(await setReference(root, slug, r, refs));
  const id = charChat(root, slug, { engine: o.engine, efforts: o.efforts });
  void useChats.getState().send(id, modifySetPrompt(slug, name, set, o.description, await readPalette(root, slug), o.view), []);
}
