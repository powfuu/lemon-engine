/** 3D tab state: the project's models, their builds and the chat of each one. */
import { Channel, invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { uid } from "../../lib/id";
import { fs, type Roots } from "../../services/workspace";
import { persistOptions } from "../../stores/persist";
import { toast } from "../../stores/toastStore";
import { useChats } from "../chat/chatStore";
import type { Engine } from "../chat/effort";
import { ensureBlender, ensureGodot } from "../installer/installer";
import { REF_MODEL, createPrompt, modelDir, modelSlug, modifyPrompt, outDir, overrides, sources, starter, starterFrom, type ModelEntry, type ModelKind, type ParamValue, type Report, type SheetInfo, type Source3D } from "./spec";

export interface Running { runId: string; step: string; cmd: string }
export interface Placed { scene: string; files: string[]; conflicts: string[] }

interface State {
  items: Record<string, ModelEntry[]>;
  running: Record<string, Running>;
  /** Result of the last build when it failed (a good one is read from report.json). */
  failed: Record<string, Report>;
  selected: Record<string, string>;
  /** `root::slug` → chat that works on that model. */
  chats: Record<string, string>;
  /** Properties unfolded above the chat. */
  propsOpen: boolean;
  sideWidth: number;
  /** Engine, effort and speed last chosen for a new model (same keys as a chat's). */
  ai: { engine?: Engine; efforts: Record<string, string> };
}

export const useModels = create<State>()(
  persist((): State => ({ items: {}, running: {}, failed: {}, selected: {}, chats: {}, propsOpen: true, sideWidth: 380, ai: { efforts: {} } }), {
    ...persistOptions,
    name: "lemon.models3d",
    partialize: ({ selected, chats, propsOpen, sideWidth, ai }) => ({ selected, chats, propsOpen, sideWidth, ai }),
  }),
);

export const keyOf = (root: string, slug: string) => `${root}::${slug}`;
const game = (root: string): Roots => ({ game: root, studio: null });
const omit = <T,>(r: Record<string, T>, k: string) => { const { [k]: _, ...rest } = r; return rest; };

export async function loadModels(root: string): Promise<ModelEntry[]> {
  const list = await invoke<ModelEntry[]>("model3d_list", { root });
  // Polled while the tab is open: keep the same object when nothing changed so nothing re-renders.
  if (JSON.stringify(useModels.getState().items[root]) !== JSON.stringify(list)) useModels.setState((s) => ({ items: { ...s.items, [root]: list } }));
  return list;
}

export const selectModel = (root: string, slug: string) => useModels.setState((s) => ({ selected: { ...s.selected, [root]: slug } }));

const readJson = async <T,>(root: string, path: string): Promise<T | null> => fs.read(game(root), path).then((r) => JSON.parse(r.text) as T, () => null);
export const readReport = (root: string, slug: string) => readJson<Report>(root, `${outDir(slug)}/report.json`);
export const readSheet = (root: string, slug: string) => readJson<SheetInfo>(root, `${outDir(slug)}/sheet.json`);

/** Models whose sources changed again while they were being built. */
const again = new Set<string>();

/** Runs one lemon3d order. Null when it was cancelled or could not run (the user is told). */
export async function runModel(root: string, slug: string, cmd: "build" | "sheet", extra: string[] = []): Promise<Report | null> {
  const key = keyOf(root, slug);
  if (useModels.getState().running[key]) {
    if (cmd === "build") again.add(key);
    return null;
  }
  const runId = uid();
  const step = (text: string) => useModels.setState((s) => ({ running: { ...s.running, [key]: { runId, step: text, cmd } } }));
  step("Preparando Blender");
  let result: Report | null = null;
  try {
    await ensureBlender();
    const ch = new Channel<string>();
    ch.onmessage = (m) => { if (useModels.getState().running[key]?.runId === runId) step(m); };
    result = JSON.parse(await invoke<string>("model3d_run", { runId, root, cmd, slug, extra, onStep: ch })) as Report;
    if (cmd === "build") useModels.setState((s) => ({ failed: result!.error ? { ...s.failed, [key]: result! } : omit(s.failed, key) }));
    else if (result.error) toast({ kind: "error", title: "No se generaron los sprites", detail: result.error });
  } catch (e) {
    const msg = String(e).replace(/^Error: /, "");
    if (msg !== "Detenido") {
      if (cmd === "build") useModels.setState((s) => ({ failed: { ...s.failed, [key]: { ok: false, slug, error: msg } } }));
      else toast({ kind: "error", title: "No se generaron los sprites", detail: msg });
    }
  } finally {
    useModels.setState((s) => ({ running: omit(s.running, key) }));
    await loadModels(root).catch(() => undefined);
  }
  if (again.delete(key)) return runModel(root, slug, "build");
  return result;
}

export function cancelModel(root: string, slug: string) {
  const key = keyOf(root, slug);
  again.delete(key);
  const r = useModels.getState().running[key];
  if (r) void invoke("model3d_cancel", { runId: r.runId });
}

/** Saves a parameter and rebuilds: no AI involved. */
export async function setParam(root: string, report: Report, name: string, value: ParamValue): Promise<void> {
  await fs.write(game(root), `${modelDir(report.slug)}/params.json`, JSON.stringify(overrides(report.params ?? [], name, value), null, 2));
  void runModel(root, report.slug, "build");
}

export async function resetParams(root: string, slug: string): Promise<void> {
  await fs.write(game(root), `${modelDir(slug)}/params.json`, "{}");
  void runModel(root, slug, "build");
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/** Everything in the project a model can start from or be guided by. */
export async function projectSources(root: string): Promise<Source3D[]> {
  const [files, models] = await Promise.all([invoke<string[]>("project_files", { root }), loadModels(root)]);
  return sources(files, models);
}

/** Extension the file is saved with; throws when it is no use as a reference. */
export function checkUpload(file: File): string {
  const ext = EXT[file.type] ?? file.name.match(REF_MODEL)?.[1]?.toLowerCase();
  if (!ext) throw new Error("Usa una imagen (PNG, JPG, WebP) o un modelo 3D (.blend, .glb, .fbx, .obj)");
  if (file.size > 64 * 1024 * 1024) throw new Error("El archivo supera los 64 MB");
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

/** Saves an image or 3D file (uploaded, or copied from the project) as the model's reference for that view, replacing the one it had; null adds a free one. */
export async function setReference(root: string, slug: string, view: string | null, from: File | Source3D, current: readonly string[]): Promise<string> {
  const { ext, b64 } = from instanceof File ? await readUpload(from) : { ext: from.path.split(".").pop()!.toLowerCase(), b64: await fs.readBase64(game(root), from.path) };
  if (view) await removeReference(root, slug, view, current);
  let n = 1;
  while (!view && current.some((f) => f.startsWith(`ref${n}.`))) n++;
  const name = `${view ?? `ref${n}`}.${ext}`;
  await fs.writeBase64(game(root), `${modelDir(slug)}/refs/${name}`, b64);
  return name;
}

export async function removeReference(root: string, slug: string, view: string, current: readonly string[]): Promise<void> {
  for (const f of current.filter((f) => f.replace(/\.[^.]+$/, "") === view)) await fs.remove(game(root), `${modelDir(slug)}/refs/${f}`);
}

/** The model's own chat (created the first time). It only exists in the 3D tab. */
export function modelChat(root: string, slug: string, ai?: { engine?: Engine; efforts: Record<string, string> }): string {
  const key = keyOf(root, slug);
  const chats = useChats.getState();
  let id = useModels.getState().chats[key];
  if (!id || !chats.threads[id]) {
    id = chats.newThread(root, "modelado", { title: `3D · ${slug}`, model: slug });
    ai ??= useModels.getState().ai;
    const created = id;
    useModels.setState((s) => ({ chats: { ...s.chats, [key]: created } }));
  }
  if (ai) {
    if (ai.engine) chats.setEngine(id, ai.engine);
    for (const [k, v] of Object.entries(ai.efforts)) chats.setEffort(id, k, v);
  }
  if (!chats.threads[id]?.model) chats.setModel(id, slug); // made when these chats lived in the assistant dock
  return id;
}

export function askModel(root: string, slug: string, text: string) {
  void useChats.getState().send(modelChat(root, slug), text, []);
}

export interface NewModel { name: string; kind: ModelKind; description: string; engine: Engine; efforts: Record<string, string>; base?: Source3D; refs: { view: string | null; from: File | Source3D }[] }

/** Creates the model with something already visible and, with a description, hands it to the AI. */
export async function createModel(root: string, n: NewModel): Promise<string> {
  const slug = modelSlug(n.name, (await loadModels(root)).map((m) => m.slug));
  for (const r of n.refs) if (r.from instanceof File) checkUpload(r.from); // before anything is created
  await fs.write(game(root), "models3d/.gdignore", "").catch(() => undefined); // already there
  const name = n.name.trim() || slug;
  if (n.base?.slug) await invoke("model3d_duplicate", { root, slug: n.base.slug, to: slug });
  else await fs.write(game(root), `${modelDir(slug)}/model.py`, n.base ? starterFrom(n.base.path) : starter(n.kind, name));
  const refs: string[] = [];
  for (const r of n.refs) refs.push(await setReference(root, slug, r.view, r.from, refs));
  await loadModels(root);
  selectModel(root, slug);
  if (n.description.trim() || refs.length || (n.base?.image && !n.base.slug)) {
    const id = modelChat(root, slug, n);
    void useChats.getState().send(id, n.base ? modifyPrompt(slug, name, n.base, n.description, refs) : createPrompt(slug, name, n.kind, n.description, refs), []);
  }
  void runModel(root, slug, "build");
  return slug;
}

export async function duplicateModel(root: string, slug: string): Promise<void> {
  const to = modelSlug(slug, (await loadModels(root)).map((m) => m.slug));
  await invoke("model3d_duplicate", { root, slug, to });
  await loadModels(root);
  selectModel(root, to);
  void runModel(root, to, "build");
}

export async function trashModel(root: string, slug: string): Promise<void> {
  cancelModel(root, slug);
  await invoke("model3d_trash", { root, slug });
  const key = keyOf(root, slug);
  const chat = useModels.getState().chats[key];
  if (chat) useChats.getState().remove(chat);
  useModels.setState((s) => ({ chats: omit(s.chats, key), failed: omit(s.failed, key) }));
  await loadModels(root);
}

export async function placeModel(root: string, slug: string, sheet: boolean, overwrite: boolean): Promise<Placed> {
  const godot = await ensureGodot();
  const r = await invoke<Placed>("model3d_place", { godot, root, slug, sheet, overwrite });
  await loadModels(root);
  return r;
}
