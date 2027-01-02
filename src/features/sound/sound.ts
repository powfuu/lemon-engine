/** Sounds tab state: the project's tracks, their per-track chats, part assignments and loop points.
 *  Generation is done by the AI agent (writes/runs scripts) — no native command, like the 3D tab's chat. */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { fs, type Roots } from "../../services/workspace";
import { persistOptions } from "../../stores/persist";
import { toast } from "../../stores/toastStore";
import { mediaKind } from "../studio/media";
import type { Transfer } from "../studio/transfers";
import { useChats } from "../chat/chatStore";
import type { Engine } from "../chat/effort";
import {
  createSoundPrompt, keyOf, parseMeta, soundDir, soundSlug,
  type LoopPoints, type SoundEntry, type SoundMeta,
} from "./spec";

export { keyOf };

interface State {
  items: Record<string, SoundEntry[]>;
  selected: Record<string, string>;
  /** `root::slug` → chat that works on that track. */
  chats: Record<string, string>;
  sideWidth: number;
  ai: { engine?: Engine; efforts: Record<string, string> };
}

export const useSounds = create<State>()(
  persist((): State => ({ items: {}, selected: {}, chats: {}, sideWidth: 380, ai: { efforts: {} } }), {
    ...persistOptions,
    name: "lemon.sounds",
    partialize: ({ selected, chats, sideWidth, ai }) => ({ selected, chats, sideWidth, ai }),
  }),
);

const game = (root: string): Roots => ({ game: root, studio: null });
const omit = <T,>(r: Record<string, T>, k: string) => { const { [k]: _, ...rest } = r; return rest; };

const readJson = async <T,>(root: string, path: string): Promise<T | null> =>
  fs.read(game(root), path).then((r) => JSON.parse(r.text) as T, () => null);

/** Reads `.lemon/sounds/*`: each folder is a track (sound.json + an audio file). */
export async function loadSounds(root: string): Promise<SoundEntry[]> {
  const dirs = await fs.list(game(root), ".lemon/sounds").catch(() => []);
  const entries: SoundEntry[] = [];
  for (const d of dirs) {
    if (!d.dir) continue;
    const files = await fs.list(game(root), d.path).catch(() => []);
    const raw = await readJson<unknown>(root, `${d.path}/sound.json`);
    const audio = files.find((f) => !f.dir && mediaKind(f.name) === "audio");
    if (!raw && !audio) continue; // empty / not a track yet
    const meta = parseMeta(raw ?? { title: d.name, file: audio?.name ?? "audio.wav" });
    if (audio && !files.some((f) => f.name === meta.file)) meta.file = audio.name;
    entries.push({ slug: d.name, meta, bytes: audio?.size });
  }
  entries.sort((a, b) => a.slug.localeCompare(b.slug));
  if (JSON.stringify(useSounds.getState().items[root]) !== JSON.stringify(entries))
    useSounds.setState((s) => ({ items: { ...s.items, [root]: entries } }));
  return entries;
}

export const selectSound = (root: string, slug: string) =>
  useSounds.setState((s) => ({ selected: { ...s.selected, [root]: slug } }));

/** Audio bytes of a track as a data URL (for the player / waveform). */
export async function readAudio(root: string, slug: string, meta: SoundMeta): Promise<string> {
  const b64 = await fs.readBase64(game(root), `${soundDir(slug)}/${meta.file}`);
  return `data:${meta.file.toLowerCase().endsWith(".mp3") ? "audio/mpeg" : "audio/wav"};base64,${b64}`;
}

/** Overwrites the track's audio file with new WAV bytes (from the deterministic editor). */
export async function writeAudio(root: string, slug: string, meta: SoundMeta, wav: ArrayBuffer): Promise<void> {
  const b64 = btoa(String.fromCharCode(...new Uint8Array(wav)));
  await fs.writeBase64(game(root), `${soundDir(slug)}/${meta.file}`, b64);
  await loadSounds(root);
}

async function writeMeta(root: string, slug: string, meta: SoundMeta): Promise<void> {
  await fs.write(game(root), `${soundDir(slug)}/sound.json`, JSON.stringify(meta, null, 2));
  await loadSounds(root);
}

/** The track's own chat (created the first time). It only exists in the Sounds tab. */
export function soundChat(root: string, slug: string, ai?: State["ai"]): string {
  const key = keyOf(root, slug);
  const chats = useChats.getState();
  let id = useSounds.getState().chats[key];
  if (!id || !chats.threads[id]) {
    id = chats.newThread(root, "sonidos", { title: `Sonido · ${slug}`, model: slug });
    ai ??= useSounds.getState().ai;
    const created = id;
    useSounds.setState((s) => ({ chats: { ...s.chats, [key]: created } }));
  }
  if (ai) {
    if (ai.engine) chats.setEngine(id, ai.engine);
    for (const [k, v] of Object.entries(ai.efforts)) chats.setEffort(id, k, v);
  }
  if (!chats.threads[id]?.model) chats.setModel(id, slug);
  return id;
}

export function askSound(root: string, slug: string, text: string): void {
  void useChats.getState().send(soundChat(root, slug), text, []);
}

export interface NewSound { name: string; description: string; engine: Engine; efforts: Record<string, string>; refs?: File[] }

const readB64 = (file: File) => new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1] ?? "");
  r.onerror = () => no(new Error("No se pudo leer el archivo"));
  r.readAsDataURL(file);
});

/** Creates the track folder and hands it to the AI with the description and any reference audio. */
export async function createSound(root: string, n: NewSound): Promise<string> {
  const slug = soundSlug(n.name, (await loadSounds(root)).map((e) => e.slug));
  const title = n.name.trim() || slug;
  await writeMeta(root, slug, { title, file: "audio.wav" });
  const refNames: string[] = [];
  for (const f of n.refs ?? []) {
    const name = f.name.replace(/[^\p{L}\p{N}._-]/gu, "_");
    await fs.writeBase64(game(root), `${soundDir(slug)}/refs/${name}`, await readB64(f));
    refNames.push(name);
  }
  selectSound(root, slug);
  const id = soundChat(root, slug, n);
  if (n.description.trim() || refNames.length) void useChats.getState().send(id, createSoundPrompt(slug, title, n.description, refNames), []);
  return slug;
}

export async function setLoop(root: string, slug: string, meta: SoundMeta, loop: LoopPoints | null): Promise<void> {
  await writeMeta(root, slug, loop ? { ...meta, loop } : { title: meta.title, file: meta.file, part: meta.part });
}

/** Imports external audio (dropped files, or a project file dragged in) as new tracks you can edit. */
export async function importSounds(root: string, items: Transfer[]): Promise<void> {
  const existing = (await loadSounds(root)).map((e) => e.slug);
  let created = "";
  let skipped = 0;
  for (const it of items) {
    if (mediaKind(it.name) !== "audio") { skipped++; continue; }
    const base = it.name.replace(/\.[^.]+$/, "");
    const ext = (it.name.split(".").pop() ?? "wav").toLowerCase();
    const slug = soundSlug(base, existing);
    existing.push(slug);
    const file = `audio.${ext}`;
    const b64 = it.path
      ? await fs.readBase64(game(root), it.path)
      : (await it.read()).split(",")[1] ?? "";
    await fs.writeBase64(game(root), `${soundDir(slug)}/${file}`, b64);
    await fs.write(game(root), `${soundDir(slug)}/sound.json`, JSON.stringify({ title: base, file }, null, 2));
    created = slug;
  }
  await loadSounds(root);
  if (created) { selectSound(root, created); toast({ kind: "success", title: "Sonido importado" }); }
  else if (skipped) toast({ kind: "info", title: "Suelta archivos de audio (mp3, wav, ogg…)" });
}

export async function trashSound(root: string, slug: string): Promise<void> {
  const dir = soundDir(slug);
  const files = await fs.list(game(root), dir).catch(() => []);
  for (const f of files) if (!f.dir) await fs.remove(game(root), f.path).catch(() => undefined);
  await fs.remove(game(root), dir).catch(() => undefined);
  const key = keyOf(root, slug);
  const chat = useSounds.getState().chats[key];
  if (chat) useChats.getState().remove(chat);
  useSounds.setState((s) => ({ chats: omit(s.chats, key), selected: omit(s.selected, root) }));
  await loadSounds(root);
}
