import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { isTauri } from "../../lib/platform";
import { useLibrary, projectName } from "../library/libraryStore";
import { useChats } from "../chat/chatStore";
import { ensureThread, newSession, newThread } from "../chat/activeThread";
import { turnProgress } from "../chat/progress";
import { effortOptions } from "../chat/effort";
import { useCodexStatus } from "../chat/codexStatus";
import { useAssets, type Asset } from "../studio/assets";
import { mediaKind, mediaUrl } from "../studio/media";
import { useSettings } from "../../stores/settingsStore";
import { useUi } from "../../stores/uiStore";
import { THEMES } from "../theme/themes";
import { CHAT_ASSISTANTS, findAgent } from "../agents/seed";
import { isDockChat } from "../chat/sessions";
import { modelOptions } from "../agents/models";
import { useAccountModels } from "../agents/accountModels";
import { phoneFiles, phoneGit, phoneMessages, phoneThread } from "./view";
import { useGit } from "../git/gitStore";
import { gitService } from "../../services/git";
import { ENGINES, ENGINE_ORDER, engineModel, isClaude } from "../chat/engine";
import { useEngines, usableEngine } from "../chat/engines";
import type { Engine } from "../chat/effort";
import { claudeModelOptions } from "../../components/chat/ModelPickers";
import { useClaudeModels } from "../agents/claudeModels";
import { useGodot } from "../godot/godotStore";
import { fs as fsService, godot as godotService } from "../../services/workspace";

/** The engine a chat really uses (its own, else the default, else the first connected). */
const chatEngine = (thread: { engine?: Engine } | undefined) => usableEngine(thread?.engine, useSettings.getState().engine);
const engineName = (e: Engine) => (ENGINES[e].access === "token" ? `${ENGINES[e].label} · API key` : ENGINES[e].label);

export interface RemoteSession {
  token: string;
  port: number;
  urls: string[];
  reach?: string;
}

interface RemoteState {
  openDialog: boolean;
  session: RemoteSession | null;
  error: string;
  open: () => void;
  closeDialog: () => void;
  stop: () => Promise<void>;
}

const THEME_IDS = new Set<string>([...THEMES.map((t) => t.id), "system"]);
const AGENT_IDS = new Set<string>(CHAT_ASSISTANTS.map((a) => a.id));
const VISUAL = /\.(png|jpe?g|gif|webp|bmp|svg|heic|heif|mp4|webm|mov|m4v)$/i;
const AUDIO = /\.(mp3|wav|ogg|m4a)$/i;
const VIDEO = /\.(mp4|webm|mov|m4v)$/i;

export const useRemote = create<RemoteState>((set) => ({
  openDialog: false,
  session: null,
  error: "",
  open: () => {
    set({ openDialog: true, error: "" });
    if (!isTauri) {
      set({ error: "El control desde el móvil funciona en la app de escritorio." });
      return;
    }
    void invoke<RemoteSession>("remote_start").then(
      (info) => set({
        session: info,
        error: info.urls.length ? "" : "No hay una IP de la red local. Conecta el ordenador al WiFi.",
      }),
      (e) => set({ error: String(e) }),
    );
  },
  closeDialog: () => set({ openDialog: false }),
  stop: async () => {
    if (isTauri) await invoke("remote_stop").catch(() => undefined);
    set({ session: null, openDialog: false, error: "" });
  },
}));

interface Job { id: number; kind: string; text: string; extra: string }

let assetsAt = 0;

function phoneAssets(items: Asset[]) {
  const out: { path: string; kind: "image" | "video" | "audio"; name: string }[] = [];
  for (const item of items) {
    const path = item.path.replace(/\\/g, "/");
    const kind = VIDEO.test(path) ? "video" : AUDIO.test(path) ? "audio" : VISUAL.test(path) ? "image" : null;
    if (!kind) continue;
    out.push({ path, kind, name: path.split("/").pop() || path });
    if (out.length >= 120) break;
  }
  return out;
}

function openThread(root: string): string {
  const id = ensureThread(root);
  if (!id) throw new Error("Abre un proyecto");
  return id;
}

function sameProject(root: string, id: string) {
  const t = useChats.getState().threads[id];
  if (!t || t.projectId !== root) throw new Error("Esa conversación no está en el proyecto");
  return t;
}

/** Paths the phone uploaded or picked. Images stay as `media:image` so both sides can show the file. */
async function filesForSend(text: string, extra: string): Promise<{ text: string; images: string[] }> {
  const paths = [...new Set(extra.split("\n").map((s) => s.trim()).filter(Boolean))].slice(0, 10);
  const images: string[] = [];
  const notes: string[] = [];
  let vision = 0;
  for (const path of paths) {
    if (path.startsWith("/") || path.includes("..") || path.includes("\\") || path.includes("\0")) throw new Error("Archivo no válido");
    const kind = mediaKind(path);
    if (kind === "image") {
      if (vision >= 4) throw new Error("Máximo 4 imágenes por mensaje");
      vision += 1;
      images.push(mediaUrl("image", path));
    } else {
      images.push(mediaUrl(kind, path));
      notes.push(`res://${path}`);
    }
  }
  return { text: [text.trim(), ...notes].filter(Boolean).join("\n"), images };
}

/** The web export the desktop served lives under `.../web/<hash>/index.html`; the phone reuses that
 *  same hash to load `/api/game/<hash>/…`. Pull it straight off the godotStore's webUrl so both sides
 *  agree without reimplementing the Rust hash. */
function gameHashFromUrl(url: string | undefined): string {
  const m = /\/web\/([0-9a-f]+)\//.exec(url ?? "");
  return m?.[1] ?? "";
}

/** Game panel: canExport means a project is open; status maps the desktop's "running" to the phone's
 *  "ready". The phone loads the iframe only when status is "ready" and a hash is present. */
function phoneGame(root: string) {
  const g = useGodot.getState();
  const canExport = !!root && g.gameRoot === root;
  const status = g.status === "running" ? "ready" : g.status; // idle | exporting | ready | error
  return {
    status: canExport ? status : "idle",
    hash: status === "ready" ? gameHashFromUrl(g.webUrl) : "",
    error: g.status === "error" ? (g.message ?? "No se pudo exportar el juego.").slice(0, 300) : "",
    canExport,
  };
}

/** Settings panel: the subset of settings the phone shows and can change. */
function phoneSettings() {
  const s = useSettings.getState();
  const themeOptions = [
    { value: "system", label: "Automático (según el sistema)" },
    ...THEMES.map((t) => ({ value: t.id, label: t.name })),
  ];
  const engineOptions = ENGINE_ORDER.map((e) => ({
    value: e,
    label: ENGINES[e].name,
    ready: !!useEngines.getState().byEngine[e]?.ready,
  }));
  return {
    theme: s.theme,
    themeOptions,
    systemDark: s.systemDark,
    systemLight: s.systemLight,
    autoLaunchGame: s.autoLaunchGame,
    notifications: s.notifications,
    godotPath: s.godotPath,
    studioPath: s.studioPath,
    commandTimeoutSec: s.commandTimeoutSec,
    engine: s.engine,
    engineOptions,
  };
}

/** Projects panel: every scanned project, with the open one flagged. */
function phoneProjects(root: string) {
  return useLibrary.getState().items.slice(0, 200).map((p) => ({
    path: p.path,
    name: p.name,
    icon: p.icon ?? "",
    version: p.version ?? "",
    branch: p.branch ?? "",
    active: p.path === root,
  }));
}

function snapshot(root: string) {
  const chats = useChats.getState();
  const settings = useSettings.getState();
  const active = root ? useUi.getState().activeThread[root] : undefined;
  const view = phoneThread(Object.values(chats.threads).filter(isDockChat), root, active);
  const thread = view.threadId ? chats.threads[view.threadId] : undefined;
  const assets = useAssets.getState();
  const status = useCodexStatus.getState().status;
  const agent = findAgent(thread?.agentId ?? "general");
  const engine = chatEngine(thread);
  const model = engineModel(engine, agent, settings);
  const effort = effortOptions(engine, model, agent.id, status, thread?.efforts);
  const models = engine === "codex"
    ? (status?.models ?? [])
    : isClaude(engine)
      ? claudeModelOptions(useClaudeModels.getState().models).map((m) => m.value).filter(Boolean)
      : modelOptions(useAccountModels.getState().ids ?? [], agent.role);
  const connected = ENGINE_ORDER.filter((e) => useEngines.getState().byEngine[e]?.ready);
  const queue = (view.threadId ? chats.queues[view.threadId] : undefined) ?? [];
  return {
    project: root ? projectName(root) : "",
    connected: !!root,
    progress: turnProgress(thread),
    threads: view.threads,
    sessions: view.sessions,
    threadId: view.threadId ?? "",
    messages: phoneMessages(thread?.messages),
    assets: assets.root === root ? phoneAssets(assets.items) : [],
    assetsLoading: !root || assets.loading || assets.root !== root,
    git: root ? phoneGit(useGit.getState().byPath[root]) : phoneGit(null),
    game: phoneGame(root),
    settings: phoneSettings(),
    projects: phoneProjects(root),
    composer: {
      engine,
      engineLabel: engineName(engine),
      engines: (connected.length ? connected : [engine]).map((e) => ({ value: e, label: engineName(e) })),
      agentId: agent.id,
      agents: CHAT_ASSISTANTS.map((a) => ({ id: a.id, name: a.name })),
      model,
      models: (models.length ? models : model ? [model] : []).slice(0, 40),
      effort: {
        levels: effort.levels,
        value: effort.value,
        auto: effort.fallback ? `Auto · ${effort.fallback}` : (effort.levels.length || (engine === "codex" && !status) ? "Auto" : "No aplica"),
        canFast: effort.canFast,
        fast: !!effort.choice.fast,
      },
      busy: !!thread?.busy,
      queue: queue.slice(0, 8).map((q) => ({
        id: q.id,
        text: (q.text || `${q.images.length} adjunto(s)`).slice(0, 160),
        effort: q.choice.effort ?? "",
        fast: !!q.choice.fast,
        files: phoneFiles(q.images),
      })),
    },
  };
}

async function act(job: Job, root: string): Promise<string> {
  const ok = "{\"ok\":true}";
  if (job.kind === "send") {
    const id = openThread(root);
    const built = await filesForSend(job.text, job.extra);
    void useChats.getState().send(id, built.text, built.images);
    return ok;
  }
  if (job.kind === "stop") {
    const id = root ? useUi.getState().activeThread[root] : undefined;
    if (id) useChats.getState().stop(id);
    return ok;
  }
  if (job.kind === "new") {
    if (!newThread(root)) throw new Error("Abre un proyecto");
    return ok;
  }
  if (job.kind === "session") {
    if (!newSession(root)) throw new Error("Abre un proyecto");
    return ok;
  }
  if (job.kind === "thread") {
    sameProject(root, job.extra);
    useUi.getState().setThread(root, job.extra);
    return ok;
  }
  if (job.kind === "rename") {
    sameProject(root, job.extra);
    useChats.getState().rename(job.extra, job.text);
    return ok;
  }
  if (job.kind === "focus") {
    sameProject(root, job.extra);
    useChats.getState().setFocus(job.extra, job.text.trim());
    return ok;
  }
  if (job.kind === "remove") {
    sameProject(root, job.extra);
    const was = useUi.getState().activeThread[root] === job.extra;
    if (useChats.getState().threads[job.extra]?.busy) useChats.getState().stop(job.extra);
    useChats.getState().remove(job.extra);
    if (was) ensureThread(root);
    return ok;
  }
  if (job.kind === "agent") {
    if (!AGENT_IDS.has(job.extra)) throw new Error("Tipo de tarea desconocido");
    const id = openThread(root);
    if (useChats.getState().threads[id]?.busy) throw new Error("Espera a que termine para cambiar el tipo");
    useChats.getState().setAgent(id, job.extra);
    return ok;
  }
  if (job.kind === "engine") {
    const id = openThread(root);
    const e = job.extra as Engine;
    if (!(e in ENGINES) || !useEngines.getState().byEngine[e]?.ready) throw new Error("Ese asistente no está conectado");
    if (useChats.getState().threads[id]?.busy) throw new Error("Espera a que termine para cambiar de asistente");
    useChats.getState().setEngine(id, e);
    return ok;
  }
  if (job.kind === "model") {
    const id = openThread(root);
    const settings = useSettings.getState();
    const thread = useChats.getState().threads[id];
    if (!thread) throw new Error("Abre un proyecto");
    const engine = chatEngine(thread);
    if (isClaude(engine)) {
      if (job.extra && !claudeModelOptions(useClaudeModels.getState().models).some((m) => m.value === job.extra)) throw new Error("Modelo no disponible");
      const role = findAgent(thread.agentId).role;
      if (role === "general") settings.set("claudeModel", job.extra);
      else settings.set("claudeModels", { ...settings.claudeModels, [role]: job.extra });
    } else if (engine === "codex") {
      const models = useCodexStatus.getState().status?.models ?? [];
      if (job.extra && models.length && !models.includes(job.extra)) throw new Error("Modelo no disponible");
      settings.set("codexModel", job.extra);
    } else {
      const role = findAgent(thread.agentId).role;
      const options = modelOptions(useAccountModels.getState().ids ?? [], role);
      if (options.length && !options.includes(job.extra)) throw new Error("Modelo no disponible");
      settings.set("models", { ...settings.models, [role]: job.extra });
    }
    return ok;
  }
  if (job.kind === "effort" || job.kind === "fast") {
    const id = openThread(root);
    const settings = useSettings.getState();
    const thread = useChats.getState().threads[id];
    if (!thread) throw new Error("Abre un proyecto");
    const agent = findAgent(thread.agentId);
    const engine = chatEngine(thread);
    const effort = effortOptions(engine, engineModel(engine, agent, settings), agent.id, useCodexStatus.getState().status, thread.efforts);
    if (job.kind === "fast") {
      if (!effort.canFast) throw new Error("Modo rápido no disponible para este modelo");
      useChats.getState().setEffort(id, effort.speedKey, job.extra === "fast" ? "fast" : "default");
    } else {
      if (job.extra && !effort.levels.includes(job.extra)) throw new Error("Esfuerzo no disponible");
      useChats.getState().setEffort(id, effort.key, job.extra);
    }
    return ok;
  }
  if (job.kind === "unqueue" || job.kind === "editqueue") {
    const id = openThread(root);
    const q = useChats.getState().queues[id]?.find((item) => item.id === job.extra);
    if (!q) throw new Error("Ya no está en la cola");
    const files = phoneFiles(q.images);
    const text = q.text;
    useChats.getState().unqueue(id, job.extra, false);
    return job.kind === "editqueue" ? JSON.stringify({ ok: true, text, files }) : ok;
  }
  if (job.kind === "theme" && THEME_IDS.has(job.extra)) { useSettings.getState().set("theme", job.extra); return ok; }
  // ── Git from the phone. Every op runs on the desktop's git (cached credentials); errors surface as text. ──
  if (job.kind.startsWith("git-")) {
    if (!root) throw new Error("Abre un proyecto");
    const git = useGit.getState();
    const refresh = () => git.refresh(root);
    if (job.kind === "git-refresh") { await refresh(); return ok; }
    if (job.kind === "git-diff") {
      const diff = await gitService.diff(root, job.extra, job.text === "staged", job.text === "untracked");
      return JSON.stringify({ ok: true, diff });
    }
    if (job.kind === "git-stage") { await gitService.stage(root, [job.extra]); await refresh(); return ok; }
    if (job.kind === "git-unstage") { await gitService.unstage(root, [job.extra]); await refresh(); return ok; }
    if (job.kind === "git-discard") {
      const f = git.byPath[root]?.files?.find((x) => x.path === job.extra);
      if (f?.untracked) await gitService.discard(root, [], [], [job.extra]);
      else await gitService.discard(root, [job.extra], [], []);
      await refresh();
      return ok;
    }
    if (job.kind === "git-commit") {
      const msg = job.text.trim();
      if (!msg) throw new Error("Escribe un mensaje de commit");
      const st = git.byPath[root];
      if (!st?.files?.length) throw new Error("No hay cambios que confirmar");
      if (!st.files.some((f) => f.staged)) await gitService.stage(root, []); // stage everything, like the desktop
      await gitService.commit(root, msg);
      await refresh();
      return ok;
    }
    if (job.kind === "git-push") { const out = await gitService.push(root); await refresh(); return JSON.stringify({ ok: true, out: (out || "Push completado").slice(0, 300) }); }
    if (job.kind === "git-pull") { const out = await gitService.pull(root); await refresh(); return JSON.stringify({ ok: true, out: (out || "Pull completado").slice(0, 300) }); }
    if (job.kind === "git-pullrebase") { const out = await gitService.pullRebase(root); await refresh(); return JSON.stringify({ ok: true, out: (out || "Pull completado").slice(0, 300) }); }
    throw new Error("Acción git desconocida");
  }
  if (job.kind === "open-project") {
    const path = job.extra;
    if (!path) throw new Error("Proyecto no válido");
    if (!useLibrary.getState().items.some((p) => p.path === path)) throw new Error("Ese proyecto ya no existe");
    useLibrary.getState().open(path);
    return ok;
  }
  if (job.kind === "game-export") {
    if (!root) throw new Error("Abre un proyecto en el ordenador");
    const godot = useGodot.getState();
    if (godot.gameRoot !== root) await godot.open(root);
    if (useGodot.getState().mode !== "web") useGodot.getState().setMode("web");
    else await useGodot.getState().exportWeb();
    return ok;
  }
  if (job.kind === "godot-detect") {
    const info = await godotService.detect(useSettings.getState().godotPath);
    if (info.path) useSettings.getState().set("godotPath", info.path);
    return JSON.stringify({ ok: true, path: info.path, version: info.version });
  }
  if (job.kind === "setting") {
    const key = job.text as keyof ReturnType<typeof useSettings.getState>;
    const value = job.extra;
    const settings = useSettings.getState();
    switch (key) {
      case "theme": case "systemDark": case "systemLight": case "engine": case "godotPath": case "studioPath":
        settings.set(key, value as never); break;
      case "autoLaunchGame": case "notifications":
        settings.set(key, value === "1" || value === "true"); break;
      case "commandTimeoutSec": {
        const n = Math.max(5, Math.min(600, parseInt(value, 10) || 60));
        settings.set("commandTimeoutSec", n); break;
      }
      default: throw new Error("Ajuste desconocido");
    }
    return ok;
  }
  if (job.kind === "files-tree") {
    if (!root) throw new Error("Abre un proyecto");
    const rel = job.text.trim();
    if (rel.startsWith("/") || rel.includes("..") || rel.includes("\\") || rel.includes("\0")) throw new Error("Ruta no válida");
    const entries = await fsService.list({ game: root, studio: null }, rel);
    return JSON.stringify({ ok: true, path: rel, entries: entries.map((e) => ({ name: e.name, path: e.path, dir: e.dir })) });
  }
  if (job.kind === "files-read") {
    if (!root) throw new Error("Abre un proyecto");
    const rel = job.extra.trim();
    if (!rel || rel.startsWith("/") || rel.includes("..") || rel.includes("\\") || rel.includes("\0")) throw new Error("Ruta no válida");
    const file = await fsService.read({ game: root, studio: null }, rel);
    return JSON.stringify({ ok: true, text: file.text });
  }
  if (job.kind === "end") return ok;
  throw new Error("Acción desconocida");
}

/** Push the studio to the phone and run whatever it asked. Send does not wait for the model. */
export async function pumpRemote() {
  if (!useRemote.getState().session) return;
  const link = await invoke<RemoteSession>("remote_link").catch(() => null);
  const cur = useRemote.getState().session;
  if (link && cur && (link.reach !== cur.reach || link.urls[0] !== cur.urls[0])) {
    useRemote.setState({ session: { ...cur, urls: link.urls, reach: link.reach } });
  }
  const root = useLibrary.getState().current ?? "";
  const assets = useAssets.getState();
  if (root && isTauri && (assets.root !== root || Date.now() - assetsAt > 30000)) {
    assetsAt = Date.now();
    void assets.load(root);
  }
  const root0 = useLibrary.getState().current ?? "";
  const engine = chatEngine(root0 ? useChats.getState().threads[useUi.getState().activeThread[root0] ?? ""] : undefined);
  if (isTauri && !useEngines.getState().loaded) void useEngines.getState().refresh();
  if (isTauri && engine === "codex" && !useCodexStatus.getState().status && !useCodexStatus.getState().loading) void useCodexStatus.getState().load();
  if (engine === "api" && useAccountModels.getState().ids === null && !useAccountModels.getState().busy) void useAccountModels.getState().load();
  if (isClaude(engine) && useClaudeModels.getState().models === null && !useClaudeModels.getState().busy) void useClaudeModels.getState().load();
  await invoke("remote_publish", { snapshot: JSON.stringify(snapshot(root)), root }).catch(() => undefined);
  const jobs = await invoke<Job[]>("remote_take").catch(() => [] as Job[]);
  for (const job of jobs) {
    if (job.kind === "end") {
      await invoke("remote_answer", { id: job.id, body: "{\"ok\":true}" }).catch(() => undefined);
      await useRemote.getState().stop();
      return;
    }
    let body = "{\"ok\":true}";
    try { body = await act(job, root); }
    catch (e) { body = JSON.stringify({ ok: false, error: String(e).slice(0, 180) }); }
    await invoke("remote_answer", { id: job.id, body }).catch(() => undefined);
  }
}
