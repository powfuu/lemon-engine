/**
 * Intelligent Plus store: references in memory, and the pipeline that turns each one into
 * knowledge, one at a time in a queue:
 *   ingest (download + analyse the video / fetch the page / copy images)
 *   → study in batches (the agent looks at every image, notes in study_notes.md)
 *   → synthesis (learned.md bible + refs.json style frames)
 * Each step's progress is visible, and each reference keeps its study conversation as a log.
 */
import { create } from "zustand";
import { fs } from "../../services/workspace";
import { media } from "../../services/media";
import { useChats } from "../chat/chatStore";
import { newWorkerThread } from "../chat/worker";
import { toast } from "../../stores/toastStore";
import {
  KNOWLEDGE_DIR, analyzeVideo, batchPrompt, batches, isImageFile, isVideoUrl, itemDir, learnedPath, newKnowledgeId,
  studyOrder, styleTestPrompt, synthesisPrompt, textStudyPrompt,
  type IngestStats, type KnowledgeEntry, type KnowledgeItem, type KnowledgeKind,
} from "./knowledge";
import { loadKnowledge, readRefs, saveIndex, writeRefs } from "./io";

const roots = (root: string) => ({ game: root, studio: null });
const MAX_IMAGE = 9 * 1024 * 1024;

export interface NewReference {
  title: string;
  kind: KnowledgeKind;
  aspects: string[];
  notes: string;
  url?: string;
  files: File[];
  wave?: string;
}

interface KnowledgeState {
  items: Record<string, KnowledgeEntry[]>;
  /** Reference id → what is happening now ("Descargando… 40 %", "Estudiando lote 2/5"…). */
  progress: Record<string, string>;
  load: (root: string) => Promise<void>;
  /** Adds a reference and queues its ingestion + study. Resolves with its id. */
  add: (root: string, input: NewReference) => Promise<string>;
  update: (root: string, id: string, p: Partial<KnowledgeItem>) => Promise<void>;
  setLearned: (root: string, id: string, text: string) => Promise<void>;
  remove: (root: string, id: string) => Promise<void>;
  /** Studies again (re-ingesting links). */
  study: (root: string, id: string) => void;
  /** Resolves when the reference has no pending work. */
  whenIdle: (id: string) => Promise<void>;
  /** Visual proof: the game redrawn in the learned style (in the study log). */
  styleTest: (root: string, id: string) => Promise<void>;
}

const toB64 = (dataUrl: string) => dataUrl.slice(dataUrl.indexOf(",") + 1);

const readDataUrl = (f: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(f);
  });

/** Big images are re-encoded as JPEG so they fit (and the model reads them faster). */
async function imageData(f: File): Promise<{ data: string; ext: string }> {
  const ext = (f.name.split(".").pop() ?? "png").toLowerCase();
  if (f.size <= MAX_IMAGE && /^(png|jpe?g|webp|gif)$/.test(ext)) return { data: await readDataUrl(f), ext: ext === "jpeg" ? "jpg" : ext };
  const bmp = await createImageBitmap(f);
  const scale = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
  const c = Object.assign(document.createElement("canvas"), { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return { data: c.toDataURL("image/jpeg", 0.88), ext: "jpg" };
}

const cleanName = (n: string) => n.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "img";
const isVideoFile = (f: File) => f.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|mkv)$/i.test(f.name);

interface Job { root: string; id: string; files: File[]; reingest: boolean }
const queue: Job[] = [];
const waiters = new Map<string, (() => void)[]>();
let busy = false;

export const useKnowledge = create<KnowledgeState>()((set, get) => {
  const list = (root: string) => get().items[root] ?? [];
  const put = (root: string, items: KnowledgeEntry[]) => set((s) => ({ items: { ...s.items, [root]: items } }));
  const persist = (root: string, items: KnowledgeEntry[]) => saveIndex(root, items.map(({ learned: _, ...i }) => i));
  const step = (id: string, text: string | null) =>
    set((s) => {
      if (text === null) {
        const { [id]: _, ...rest } = s.progress;
        return { progress: rest };
      }
      return { progress: { ...s.progress, [id]: text } };
    });
  const patch = async (root: string, id: string, p: Partial<KnowledgeEntry>) => {
    const items = list(root).map((i) => (i.id === id ? { ...i, ...p } : i));
    put(root, items);
    await persist(root, items).catch(() => undefined);
  };

  async function writeVideo(root: string, id: string, blob: Blob, stats: IngestStats): Promise<string[]> {
    const a = await analyzeVideo(blob, (s) => step(id, s));
    step(id, "Guardando fotogramas…");
    for (const f of a.files) await fs.writeBase64(roots(root), `${itemDir(id)}/${f.name}`, toB64(f.data));
    stats.duration = (stats.duration ?? 0) + a.duration;
    stats.scenes = (stats.scenes ?? 0) + a.scenes;
    stats.bursts = (stats.bursts ?? 0) + a.bursts;
    return a.files.map((f) => f.name);
  }

  /** Turns the source into files in the reference folder. */
  async function ingest(job: Job): Promise<void> {
    const item = list(job.root).find((i) => i.id === job.id);
    if (!item) return;
    await fs.write(roots(job.root), `${KNOWLEDGE_DIR}/.gdignore`, "").catch(() => undefined);
    const files = new Set(job.reingest ? [] : item.files);
    const stats: IngestStats = job.reingest ? {} : { ...item.stats };
    if (item.url && (job.reingest || !item.files.length)) {
      if (isVideoUrl(item.url) || item.kind === "video") {
        step(job.id, "Preparando la descarga del vídeo…");
        try {
          const v = await media.download(item.url, (s) => step(job.id, s));
          stats.sourceTitle = v.title || stats.sourceTitle;
          step(job.id, `Cargando el vídeo (${Math.round(v.bytes / 1048576)} MB)…`);
          const bytes = await media.read(v.path);
          for (const f of await writeVideo(job.root, job.id, new Blob([bytes], { type: "video/mp4" }), stats)) files.add(f);
        } catch (e) {
          // Not a downloadable video: study it as a page.
          if (isVideoUrl(item.url) && item.kind === "video") throw new Error(`No se pudo descargar el vídeo: ${String(e)}`);
        }
      }
      if (!files.size) {
        const r = await media.page(job.root, itemDir(job.id), item.url, (s) => step(job.id, s));
        r.images.forEach((f) => files.add(f));
        if (r.text_chars > 200) files.add("page.md");
        stats.pageImages = r.images.length;
        stats.pageText = r.text_chars;
        stats.sourceTitle = r.title || stats.sourceTitle;
      }
    }
    let n = 0;
    for (const f of job.files) {
      if (isVideoFile(f)) {
        step(job.id, `Analizando ${f.name}…`);
        stats.sourceTitle = stats.sourceTitle ?? f.name;
        for (const x of await writeVideo(job.root, job.id, f, stats)) files.add(x);
      } else if (f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name)) {
        const { data, ext } = await imageData(f);
        const name = `img_${String(++n).padStart(2, "0")}_${cleanName(f.name)}.${ext}`;
        await fs.writeBase64(roots(job.root), `${itemDir(job.id)}/${name}`, toB64(data));
        files.add(name);
      } else if (/\.(txt|md)$/i.test(f.name) && f.size < 300_000) {
        const name = `${cleanName(f.name)}.md`;
        await fs.write(roots(job.root), `${itemDir(job.id)}/${name}`, await f.text());
        files.add(name);
      }
    }
    await patch(job.root, job.id, { files: [...files], stats });
  }

  async function studyItem(root: string, id: string): Promise<boolean> {
    const item = list(root).find((i) => i.id === id);
    if (!item) return false;
    const threadId = await newWorkerThread(root, `Estudio · ${item.title}`);
    await patch(root, id, { studyThread: threadId });
    const chats = () => useChats.getState();
    const lastOk = () => chats().threads[threadId]?.turns.at(-1)?.status === "done";
    const images = studyOrder(item.files);
    await fs.write(roots(root), `${itemDir(id)}/study_notes.md`, `# Notas de estudio: ${item.title}\n\n`).catch(() => undefined);
    if (!images.length) {
      step(id, "Investigando la referencia en internet…");
      await chats().send(threadId, textStudyPrompt(item), []);
      // It may have downloaded images into the folder.
      const listed = await fs.list(roots(root), itemDir(id)).catch(() => []);
      const found = listed.filter((e) => !e.dir && isImageFile(e.name)).map((e) => e.name);
      if (found.length) await patch(root, id, { files: [...new Set([...item.files, ...found])] });
    } else {
      const groups = batches(images);
      for (const [i, g] of groups.entries()) {
        step(id, `Estudiando el material: lote ${i + 1} de ${groups.length}`);
        await chats().send(threadId, batchPrompt(item, g, i, groups.length), g.map((f) => `media:image/${itemDir(id)}/${f}`));
        if (!lastOk()) return false;
      }
      step(id, "Escribiendo la guía de producción…");
      await chats().send(threadId, synthesisPrompt(item, images), []);
    }
    if (!lastOk()) return false;
    const fresh = list(root).find((i) => i.id === id) ?? item;
    let learned = await fs.read(roots(root), learnedPath(id)).then((r) => r.text, () => "");
    if (!learned.trim()) {
      const last = chats().threads[threadId]?.messages.filter((m) => m.kind === "assistant").at(-1);
      if (last?.kind === "assistant" && last.text.trim().length > 200) {
        learned = last.text.trim();
        await fs.write(roots(root), learnedPath(id), `${learned}\n`).catch(() => undefined);
      }
    }
    let refs = await readRefs(root, fresh);
    if (!refs.length) {
      // The agent did not pick: scenes first, then page/own images.
      refs = studyOrder(fresh.files).filter((f) => !f.startsWith("burst_") && f !== "sheet.jpg").slice(0, 6);
      if (refs.length) await writeRefs(root, id, refs).catch(() => undefined);
    }
    await patch(root, id, { learned, refs, ...(learned.trim() ? { learnedAt: Date.now() } : {}) });
    return !!learned.trim();
  }

  async function pump() {
    if (busy) return;
    busy = true;
    try {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const title = list(job.root).find((i) => i.id === job!.id)?.title ?? "Referencia";
        try {
          await ingest(job);
          const ok = await studyItem(job.root, job.id);
          toast(ok ? { kind: "success", title: "Referencia aprendida", detail: title } : { kind: "error", title: "No se pudo estudiar la referencia", detail: `${title}: mira el registro del estudio.` });
        } catch (e) {
          toast({ kind: "error", title: "Error con la referencia", detail: `${title}: ${String(e)}` });
        }
        step(job.id, null);
        for (const w of waiters.get(job.id) ?? []) w();
        waiters.delete(job.id);
      }
    } finally {
      busy = false;
    }
  }

  const enqueue = (job: Job) => {
    if (queue.some((j) => j.id === job.id) || get().progress[job.id]) return;
    queue.push(job);
    step(job.id, "En cola");
    void pump();
  };

  return {
    items: {},
    progress: {},
    load: async (root) => put(root, await loadKnowledge(root)),
    add: async (root, input) => {
      const id = newKnowledgeId();
      const item: KnowledgeEntry = {
        id,
        title: input.title.trim() || input.files[0]?.name || input.url || "Referencia",
        kind: input.kind,
        aspects: input.aspects,
        notes: input.notes,
        files: [],
        url: input.url?.trim() || undefined,
        enabled: true,
        createdAt: Date.now(),
        learned: "",
        wave: input.wave,
      };
      const items = [item, ...list(root)];
      put(root, items);
      await persist(root, items);
      enqueue({ root, id, files: input.files, reingest: false });
      return id;
    },
    update: (root, id, p) => patch(root, id, p),
    setLearned: async (root, id, text) => {
      await fs.write(roots(root), learnedPath(id), text.trim() ? `${text.trim()}\n` : "");
      put(root, list(root).map((i) => (i.id === id ? { ...i, learned: text.trim() } : i)));
    },
    remove: async (root, id) => {
      const item = list(root).find((i) => i.id === id);
      if (!item) return;
      const listed = await fs.list(roots(root), itemDir(id)).catch(() => []);
      for (const e of listed) if (!e.dir) await fs.remove(roots(root), `${itemDir(id)}/${e.name}`).catch(() => undefined);
      await fs.remove(roots(root), itemDir(id)).catch(() => undefined);
      const items = list(root).filter((i) => i.id !== id);
      put(root, items);
      await persist(root, items);
    },
    study: (root, id) => {
      const item = list(root).find((i) => i.id === id);
      if (item) enqueue({ root, id, files: [], reingest: !!item.url });
    },
    whenIdle: (id) => (get().progress[id] ? new Promise<void>((ok) => waiters.set(id, [...(waiters.get(id) ?? []), ok])) : Promise.resolve()),
    styleTest: async (root, id) => {
      const item = list(root).find((i) => i.id === id);
      if (!item || get().progress[id]) return;
      step(id, "Haciendo la prueba visual…");
      try {
        const threadId = item.studyThread && useChats.getState().threads[item.studyThread] ? item.studyThread : await newWorkerThread(root, `Estudio · ${item.title}`);
        if (threadId !== item.studyThread) await patch(root, id, { studyThread: threadId });
        await useChats.getState().send(threadId, styleTestPrompt(item), (item.refs ?? []).slice(0, 6).map((f) => `media:image/${itemDir(id)}/${f}`));
      } finally {
        step(id, null);
      }
    },
  };
});
