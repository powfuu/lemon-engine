/**
 * Intelligent Plus store: the project's references in memory, adding/removing them, and the
 * study queue (one reference at a time, each in its own background worker conversation).
 */
import { create } from "zustand";
import { fs } from "../../services/workspace";
import { useChats } from "../chat/chatStore";
import { useUi } from "../../stores/uiStore";
import { toast } from "../../stores/toastStore";
import {
  KNOWLEDGE_DIR, itemDir, learnedPath, newKnowledgeId, studyPrompt, videoKeyframes,
  type KnowledgeEntry, type KnowledgeItem, type KnowledgeKind,
} from "./knowledge";
import { loadKnowledge, saveIndex } from "./io";

const roots = (root: string) => ({ game: root, studio: null });
const MAX_IMAGE = 9 * 1024 * 1024;

interface KnowledgeState {
  items: Record<string, KnowledgeEntry[]>;
  /** Reference ids being studied or waiting to be. */
  studying: Record<string, "queued" | "running">;
  load: (root: string) => Promise<void>;
  add: (root: string, input: NewReference) => Promise<void>;
  update: (root: string, id: string, p: Partial<KnowledgeItem>) => Promise<void>;
  setLearned: (root: string, id: string, text: string) => Promise<void>;
  remove: (root: string, id: string) => Promise<void>;
  study: (root: string, id: string) => void;
}

export interface NewReference {
  title: string;
  kind: KnowledgeKind;
  aspects: string[];
  notes: string;
  url?: string;
  files: File[];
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
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return { data: c.toDataURL("image/jpeg", 0.88), ext: "jpg" };
}

const cleanName = (n: string) => n.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "img";

const queue: { root: string; id: string }[] = [];
let busy = false;

export const useKnowledge = create<KnowledgeState>()((set, get) => {
  const list = (root: string) => get().items[root] ?? [];
  const put = (root: string, items: KnowledgeEntry[]) => set((s) => ({ items: { ...s.items, [root]: items } }));
  const persist = (root: string, items: KnowledgeEntry[]) => saveIndex(root, items.map(({ learned: _, ...i }) => i));

  async function runStudy(root: string, id: string) {
    const item = list(root).find((i) => i.id === id);
    if (!item) return;
    set((s) => ({ studying: { ...s.studying, [id]: "running" } }));
    const chats = useChats.getState();
    const cur = chats.threads[useUi.getState().activeThread[root] ?? ""];
    const threadId = chats.newThread(root, cur?.agentId ?? "general", { title: `Estudio · ${item.title}`, worker: true });
    if (cur?.engine) chats.setEngine(threadId, cur.engine);
    if (cur?.efforts) for (const [k, v] of Object.entries(cur.efforts)) chats.setEffort(threadId, k, v);
    await get().update(root, id, { studyThread: threadId });
    // The model sees the material directly (contact sheet first, then frames/images).
    const pics = [...item.files].sort((a, b) => (a.startsWith("sheet") ? -1 : b.startsWith("sheet") ? 1 : 0)).filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f)).slice(0, 8);
    await useChats.getState().send(threadId, studyPrompt(item), pics.map((f) => `media:image/${itemDir(id)}/${f}`));
    let learned = await fs.read(roots(root), learnedPath(id)).then((r) => r.text, () => "");
    const thread = useChats.getState().threads[threadId];
    if (!learned.trim()) {
      // The agent answered without writing the file: keep its answer as the lesson.
      const last = thread?.messages.filter((m) => m.kind === "assistant").at(-1);
      if (last?.kind === "assistant" && last.text.trim().length > 80) {
        learned = last.text.trim();
        await fs.write(roots(root), learnedPath(id), `${learned}\n`).catch(() => undefined);
      }
    }
    const ok = !!learned.trim() && thread?.turns.at(-1)?.status === "done";
    const items = list(root).map((i) => (i.id === id ? { ...i, learned, ...(ok ? { learnedAt: Date.now() } : {}) } : i));
    put(root, items);
    await persist(root, items).catch(() => undefined);
    toast(ok ? { kind: "success", title: "Referencia aprendida", detail: item.title } : { kind: "error", title: "No se pudo estudiar la referencia", detail: `${item.title}: mira el registro del estudio.` });
  }

  async function pump() {
    if (busy) return;
    busy = true;
    try {
      for (let next = queue.shift(); next; next = queue.shift()) {
        await runStudy(next.root, next.id).catch((e) => toast({ kind: "error", title: "Error al estudiar", detail: String(e) }));
        set((s) => {
          const { [next!.id]: _, ...rest } = s.studying;
          return { studying: rest };
        });
      }
    } finally {
      busy = false;
    }
  }

  return {
    items: {},
    studying: {},
    load: async (root) => put(root, await loadKnowledge(root)),
    add: async (root, input) => {
      const id = newKnowledgeId();
      const dir = itemDir(id);
      // Godot must not import the reference frames as game resources.
      await fs.write(roots(root), `${KNOWLEDGE_DIR}/.gdignore`, "").catch(() => undefined);
      const files: string[] = [];
      let n = 0;
      for (const f of input.files) {
        if (f.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|mkv)$/i.test(f.name)) {
          const { frames, sheet } = await videoKeyframes(f, 12);
          const tag = cleanName(f.name);
          if (sheet) {
            const name = `sheet_${tag}.jpg`;
            await fs.writeBase64(roots(root), `${dir}/${name}`, toB64(sheet), "");
            files.push(name);
          }
          for (const [i, fr] of frames.entries()) {
            const name = `${tag}_f${String(i + 1).padStart(2, "0")}.jpg`;
            await fs.writeBase64(roots(root), `${dir}/${name}`, toB64(fr), "");
            files.push(name);
          }
        } else if (f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name)) {
          const { data, ext } = await imageData(f);
          const name = `${cleanName(f.name)}_${++n}.${ext}`;
          await fs.writeBase64(roots(root), `${dir}/${name}`, toB64(data), "");
          files.push(name);
        } else if (/\.(txt|md)$/i.test(f.name) && f.size < 200_000) {
          const name = `${cleanName(f.name)}.md`;
          await fs.write(roots(root), `${dir}/${name}`, await f.text());
          files.push(name);
        }
      }
      const item: KnowledgeEntry = {
        id,
        title: input.title.trim() || input.files[0]?.name || input.url || "Referencia",
        kind: input.kind,
        aspects: input.aspects,
        notes: input.notes,
        files,
        url: input.url?.trim() || undefined,
        enabled: true,
        createdAt: Date.now(),
        learned: "",
      };
      const items = [item, ...list(root)];
      put(root, items);
      await persist(root, items);
      get().study(root, id);
    },
    update: async (root, id, p) => {
      const items = list(root).map((i) => (i.id === id ? { ...i, ...p } : i));
      put(root, items);
      await persist(root, items);
    },
    setLearned: async (root, id, text) => {
      await fs.write(roots(root), learnedPath(id), text.trim() ? `${text.trim()}\n` : "");
      put(root, list(root).map((i) => (i.id === id ? { ...i, learned: text.trim() } : i)));
    },
    remove: async (root, id) => {
      const item = list(root).find((i) => i.id === id);
      if (!item) return;
      for (const f of [...item.files, "learned.md"]) await fs.remove(roots(root), `${itemDir(id)}/${f}`).catch(() => undefined);
      await fs.remove(roots(root), itemDir(id)).catch(() => undefined);
      const items = list(root).filter((i) => i.id !== id);
      put(root, items);
      await persist(root, items);
    },
    study: (root, id) => {
      if (get().studying[id]) return;
      queue.push({ root, id });
      set((s) => ({ studying: { ...s.studying, [id]: "queued" } }));
      void pump();
    },
  };
});
