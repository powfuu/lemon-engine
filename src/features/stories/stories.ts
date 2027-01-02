/** Stories/notes tab: markdown files under `stories/` in the project, shared through git and read by the AI. */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { fs, type Roots } from "../../services/workspace";
import { persistOptions } from "../../stores/persist";
import { useChats } from "../chat/chatStore";
import { parseCsv, toCsv } from "./csv";

export interface Note { path: string; name: string }

export const DIR = "stories";
export const MEDIA = `${DIR}/_media`;
/** Dialogues live in a Godot translation CSV, so the game reads them per language with tr("KEY"). */
export const CSV_NAME = "dialogos";
export const CSV_PATH = `${DIR}/${CSV_NAME}.csv`;
const game = (root: string): Roots => ({ game: root, studio: null });

/** A title made safe as a file name: no path separators or reserved characters, accents and spaces kept. */
export const safeTitle = (s: string) => s.trim().replace(/[/\\:*?"<>|]+/g, "-").replace(/\s+/g, " ").slice(0, 80).trim() || "Nota";

interface State {
  items: Record<string, Note[]>;
  selected: Record<string, string>;
  /** Editor vs split vs preview, remembered across projects. */
  mode: "edit" | "split" | "read";
  /** Which panel of the tab is shown. */
  section: "historia" | "dialogos";
  /** `root` → the chat thread that works on this project's stories and dialogues. */
  chat: Record<string, string>;
  chatOpen: boolean;
  chatWidth: number;
  /** Language the note reader substitutes `{KEY}` placeholders into ("" = first available). */
  viewLocale: string;
}

export const useStories = create<State>()(
  persist((): State => ({ items: {}, selected: {}, mode: "split", section: "historia", chat: {}, chatOpen: true, chatWidth: 380, viewLocale: "" }), {
    ...persistOptions,
    name: "lemon.stories",
    partialize: ({ selected, mode, section, chat, chatOpen, chatWidth, viewLocale }) => ({ selected, mode, section, chat, chatOpen, chatWidth, viewLocale }),
  }),
);

const noteOf = (name: string): Note => ({ path: `${DIR}/${name}`, name: name.replace(/\.md$/i, "") });

export async function loadNotes(root: string): Promise<Note[]> {
  const list = await fs.list(game(root), DIR).then((e) => e, () => []);
  const notes = list.filter((e) => !e.dir && /\.md$/i.test(e.name)).map((e) => noteOf(e.name)).sort((a, b) => a.name.localeCompare(b.name));
  if (JSON.stringify(useStories.getState().items[root]) !== JSON.stringify(notes)) useStories.setState((s) => ({ items: { ...s.items, [root]: notes } }));
  return notes;
}

export const selectNote = (root: string, path: string) => useStories.setState((s) => ({ selected: { ...s.selected, [root]: path } }));

/** Creates a new empty note with a unique title and selects it. Returns its path. */
export async function createNote(root: string, title: string): Promise<string> {
  const taken = new Set((useStories.getState().items[root] ?? []).map((n) => n.name.toLowerCase()));
  const base = safeTitle(title);
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
  const path = `${DIR}/${name}.md`;
  await fs.write(game(root), path, `# ${name}\n\n`);
  await loadNotes(root);
  selectNote(root, path);
  return path;
}

/** Renames a note's file to a new title (the body is kept). Returns the new path, or the old one if unchanged. */
export async function renameNote(root: string, note: Note, title: string): Promise<string> {
  const name = safeTitle(title);
  if (!name || name === note.name) return note.path;
  const taken = new Set((useStories.getState().items[root] ?? []).filter((n) => n.path !== note.path).map((n) => n.name.toLowerCase()));
  if (taken.has(name.toLowerCase())) throw new Error(`Ya existe una nota llamada «${name}»`);
  const to = `${DIR}/${name}.md`;
  const cur = await fs.read(game(root), note.path);
  await fs.write(game(root), to, cur.text);
  await fs.remove(game(root), note.path);
  await loadNotes(root);
  if (useStories.getState().selected[root] === note.path) selectNote(root, to);
  return to;
}

export async function trashNote(root: string, note: Note): Promise<void> {
  await fs.remove(game(root), note.path);
  const notes = await loadNotes(root);
  if (useStories.getState().selected[root] === note.path) selectNote(root, notes[0]?.path ?? "");
}

const EXT_IMG = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp"]);
const EXT_VIDEO = new Set(["mp4", "webm", "ogg", "mov"]);

/** Copies a dropped/picked file into `stories/_media/` (name made unique) and returns the markdown to insert. */
export async function attachMedia(root: string, file: File): Promise<string> {
  if (file.size > 128 * 1024 * 1024) throw new Error("El archivo supera los 128 MB");
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!EXT_IMG.has(ext) && !EXT_VIDEO.has(ext)) throw new Error("Usa una imagen (PNG, JPG, WebP, GIF) o un vídeo (MP4, WebM, MOV)");
  const taken = new Set((await fs.list(game(root), MEDIA).catch(() => [])).map((e) => e.name.toLowerCase()));
  const dot = file.name.lastIndexOf(".");
  const stem = (dot > 0 ? file.name.slice(0, dot) : file.name).replace(/[/\\:*?"<>|]+/g, "-");
  let name = file.name.replace(/[/\\:*?"<>|]+/g, "-");
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${stem} ${i}.${ext}`;
  const b64 = await new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => no(new Error("No se pudo leer el archivo"));
    r.readAsDataURL(file);
  });
  const rel = `${MEDIA}/${name}`;
  await fs.writeBase64(game(root), rel, b64);
  // ponytail: video shown as a link that opens in a Lemon tab | upgrade: inline <video> in the preview
  return EXT_VIDEO.has(ext) ? `[▶ ${name}](${rel})` : `![${stem}](${rel})`;
}

// --- Dialogues: a Godot translation CSV (keys,es,en,…) the game reads with tr("KEY") ---

export interface DialogueRow { key: string; values: Record<string, string> }
export interface Dialogues { locales: string[]; rows: DialogueRow[] }

export const LOCALE_NAMES: Record<string, string> = { es: "Español", en: "English", fr: "Français", de: "Deutsch", it: "Italiano", pt: "Português", "pt_BR": "Português (BR)", ja: "日本語", ko: "한국어", zh: "中文", ru: "Русский", ar: "العربية", nl: "Nederlands", pl: "Polski", tr: "Türkçe", uk: "Українська" };
export const localeName = (l: string) => LOCALE_NAMES[l] ?? l;
export const localeOk = (l: string) => /^[a-z]{2,3}(_[A-Za-z0-9]+)?$/.test(l.trim());

/**
 * Replaces dialogue-key placeholders in a note with their translation for `locale`, so the reader
 * sees the real text instead of the `{KEY}` code. A `{KEY}` with no matching dialogue is left as-is;
 * a known key with no text in `locale` falls back to any language that has it, then to the key.
 */
export function fillDialogues(text: string, d: Dialogues, locale: string): string {
  if (!d.rows.length) return text;
  const byKey = new Map(d.rows.map((r) => [r.key.toUpperCase(), r]));
  return text.replace(/\{([A-Za-z0-9_]+)\}/g, (whole, key: string) => {
    const row = byKey.get(key.toUpperCase());
    if (!row) return whole;
    return row.values[locale]?.trim() || d.locales.map((l) => row.values[l]).find((v) => v?.trim()) || key;
  });
}

/** Reads the dialogues CSV, or a seeded empty one (with project locales) when there is none yet. */
export async function loadDialogues(root: string): Promise<{ data: Dialogues; version: string | null }> {
  const r = await fs.read(game(root), CSV_PATH).catch(() => null);
  if (!r) return { data: { locales: await godotLocales(root), rows: [] }, version: null };
  const grid = parseCsv(r.text).filter((row) => row.some((c) => c.trim() !== ""));
  const locales = (grid[0] ?? ["keys"]).slice(1).map((s) => s.trim()).filter(Boolean);
  const rows = grid.slice(1).map((cols) => ({ key: cols[0] ?? "", values: Object.fromEntries(locales.map((l, i) => [l, cols[i + 1] ?? ""])) })).filter((row) => row.key.trim() !== "");
  return { data: { locales, rows }, version: r.version };
}

export async function saveDialogues(root: string, d: Dialogues, version?: string | null): Promise<string> {
  const grid = [["keys", ...d.locales], ...d.rows.map((row) => [row.key, ...d.locales.map((l) => row.values[l] ?? "")])];
  const v = await fs.write(game(root), CSV_PATH, toCsv(grid), version ?? undefined);
  await registerGodot(root, d.locales).catch(() => undefined); // best-effort: keep Godot wired to the CSV
  return v;
}

/** The `.import` sidecar that tells Godot to treat the CSV as translations (compressed, comma-delimited). */
const IMPORT_SIDECAR = `[remap]\n\nimporter="csv_translation"\ntype="Translation"\n\n[params]\n\ncompress=true\ndelimiter=0\n`;

/** Locales already wired in project.godot, read from the registered `.translation` paths. */
export async function godotLocales(root: string): Promise<string[]> {
  const proj = await fs.read(game(root), "project.godot").catch(() => null);
  if (!proj) return [];
  const m = /locale\/translations=PackedStringArray\(([^)]*)\)/.exec(proj.text);
  if (!m) return [];
  return [...new Set([...m[1]!.matchAll(/\.([A-Za-z0-9_]+)\.translation/g)].map((x) => x[1]!))];
}

/** Writes the import sidecar and registers the per-locale `.translation` paths in project.godot (Godot generates them on import). */
async function registerGodot(root: string, locales: string[]): Promise<void> {
  if (!locales.length) return;
  await fs.write(game(root), `${CSV_PATH}.import`, IMPORT_SIDECAR).catch(() => undefined);
  const proj = await fs.read(game(root), "project.godot").catch(() => null);
  if (!proj) return;
  const paths = locales.map((l) => `res://${DIR}/${CSV_NAME}.${l}.translation`);
  const line = `locale/translations=PackedStringArray(${paths.map((p) => `"${p}"`).join(", ")})`;
  let text = proj.text;
  if (/^locale\/translations=.*$/m.test(text)) text = text.replace(/^locale\/translations=.*$/m, line);
  else if (/^\[internationalization\]\s*$/m.test(text)) text = text.replace(/^\[internationalization\]\s*$/m, (h) => `${h}\n${line}`);
  else text = `${text.replace(/\s*$/, "")}\n\n[internationalization]\n\n${line}\n`;
  if (text !== proj.text) await fs.write(game(root), "project.godot", text, proj.version);
}

/** The project's own story chat (role "historia"), created the first time. Shared by the whole tab. */
export function storiesChat(root: string): string {
  const chats = useChats.getState();
  let id = useStories.getState().chat[root];
  if (!id || !chats.threads[id]) {
    id = chats.newThread(root, "historia", { title: "Historia y diálogos" });
    const created = id;
    useStories.setState((s) => ({ chat: { ...s.chat, [root]: created } }));
  }
  return id;
}
