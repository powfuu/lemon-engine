import { effortOptions, type Engine, type RunChoice } from "./effort";
import { clearSent } from "./drafts";
import { ensureGodot } from "../installer/installer";
import { previews, type PreviewMedia } from "../../services/previews";
import { engineHandoff, engineModel, isClaude } from "./engine";
import { usableEngine } from "./engines";
import { useCodexStatus } from "./codexStatus";
import { gifSheet } from "../studio/gif";
import { isModelImage, mimeFor } from "../studio/media";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { uid } from "../../lib/id";
import { openai } from "../../services/openai";
import { checkpoint, exec, fs, type Change, type Roots } from "../../services/workspace";
import { useSettings } from "../../stores/settingsStore";
import { deferredStorage } from "../../services/persistence";
import { toast } from "../../stores/toastStore";
import { confirmDialog } from "../../components/ui/ConfirmDialog";
import { resolveModel } from "../agents/roles";
import { findAgent } from "../agents/seed";
import { projectName } from "../library/libraryStore";
import { notify } from "../../services/notify";
import { parseToolArgs, toolOutputsInput } from "./chatParse";
import { releaseAll } from "./claims";
import { currentGame } from "../studio/studio";
import { buildInstructions } from "../sections/instructions";
import { TOOL_DEFS, runTool, type ToolName } from "./tools";
import { codex } from "../../services/codex";
import { claude } from "../../services/claude";
import { claudeParser } from "./claudeEvents";
import { useClaudeLimits } from "./claudeLimits";
import { codexOps } from "./codexEvents";
import { interrupted } from "./recovery";
import { isDockChat, sessionsOf, sessionsPrompt } from "./sessions";
import { DEFAULT_CONFIG, activeCustom, renderRules, styleFilePath, type AgentConfig } from "../agentConfig/config";
import { knowledgeBlock } from "../knowledge/knowledge";
import { activeRefPaths, loadKnowledge } from "../knowledge/io";
import { useRuleLibrary } from "../agentConfig/library";
import { loadAgentConfig } from "../agentConfig/store";

/** Data URLs the model can see. `media:image/…` stays on disk until this turn. */
async function modelImages(root: string | null, images: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const url of images) {
    let data = url;
    const media = /^media:image\/(.+)$/.exec(url);
    if (media) {
      if (!root) continue;
      try {
        data = `data:${mimeFor(media[1]!)};base64,${await fs.readBase64({ game: root, studio: null }, media[1]!)}`;
      } catch {
        continue;
      }
    }
    if (!isModelImage(data)) continue;
    out.push(/^data:image\/gif[;,]/i.test(data) ? gifSheet(data, true).png : data);
  }
  return out;
}

/** Global art-style images, as data URLs the model sees before it writes an art prompt. */
async function projectStyle(root: string | null, files: string[]): Promise<string[]> {
  if (!root || !files.length) return [];
  const out: string[] = [];
  for (const name of files.slice(0, 10)) {
    try {
      let data = `data:${mimeFor(name)};base64,${await fs.readBase64({ game: root, studio: null }, styleFilePath(name))}`;
      if (/^data:image\/gif[;,]/i.test(data)) data = gifSheet(data, true).png;
      if (isModelImage(data)) out.push(data);
    } catch {
      /* A missing style file is skipped; the rest still apply. */
    }
  }
  return out;
}

export interface Turn {
  id: string;
  startedAt: number;
  endedAt?: number;
  status: "running" | "done" | "stopped" | "error";
  /** Tree shas from git_checkpoint. */
  checkpoints: { repo: string; before: string; after?: string }[];
  files?: number;
  undone?: boolean;
}

export type ChatMessage =
  | { id: string; kind: "user"; choice?: RunChoice; text: string; images: string[]; at: number }
  | { id: string; kind: "assistant"; text: string; model: string; at: number; turnId: string }
  | {
      id: string; kind: "tool"; turnId: string; callId: string; name: ToolName; args: Record<string, unknown>;
      status: "running" | "ok" | "error" | "cancelled"; output?: string; image?: string; startedAt: number; endedAt?: number;
    }
  | { id: string; kind: "error" | "note"; text: string; at: number }
  /** What the agent left in its turn's preview folder (videos, images, proposed files), like Codex. */
  | { id: string; kind: "preview"; turnId: string; at: number; root: string; dir: string; media: PreviewMedia[]; files: string[]; errors: string[]; imported?: string[]; implemented?: boolean };

export interface ChatThread {
  efforts?: Record<string, string>;
  id: string;
  projectId: string;
  agentId: string;
  title: string;
  lastResponseId?: string;
  messages: ChatMessage[];
  turns: Turn[];
  busy: boolean;
  /** ms; last activity, for the conversation list. */
  updatedAt?: number;
  /** Codex thread id when this conversation runs on the ChatGPT plan (resumed every turn). */
  codexSession?: string;
  /** Engine this chat uses; absent = the default from Ajustes. */
  engine?: Engine;
  /** Claude Code session id, continued with `--resume` on the next turn. */
  claudeSession?: string;
  /** Chat this session belongs to (parallel sessions share it); absent = its own chat. */
  group?: string;
  /** What this session is in charge of (told to it and to its sibling sessions). */
  focus?: string;
  createdAt?: number;
  /** Background work (Motor Drive AI waves, Intelligent Plus studies): kept out of the chat lists. */
  worker?: boolean;
  /** Slug of the 3D model this chat works on: it lives in the 3D tab, not in the assistant dock. */
  model?: string;
}

export interface Draft { text: string; images: string[] }
export interface QueuedMsg extends Draft { id: string; choice: RunChoice }

const MAX_ROUNDS = 40;
const KEEP_MESSAGES = 200;
const KEEP_TURNS = 50;

interface ChatState {
  threads: Record<string, ChatThread>;
  drafts: Record<string, Draft>;
  /** Messages written while the assistant works; sent one by one when each turn ends. */
  queues: Record<string, QueuedMsg[]>;
  /** Removes a queued message; with `toDraft` it goes back to the composer to edit. */
  unqueue: (threadId: string, id: string, toDraft?: boolean) => void;
  runIds: Record<string, string | null>;
  newThread: (projectId: string, agentId: string, opts?: { group?: string; title?: string; worker?: boolean; model?: string }) => string;
  /** Moves an existing chat to the 3D tab, as the one of that model. */
  setModel: (threadId: string, model: string) => void;
  setFocus: (threadId: string, focus: string) => void;
  setEffort: (id: string, key: string, value: string) => void;
  setAgent: (threadId: string, agentId: string) => void;
  /** This chat's engine (the default for new chats is in Ajustes). */
  setEngine: (threadId: string, engine: Engine) => void;
  setDraft: (threadId: string, draft: Draft) => void;
  addToComposer: (threadId: string, text: string, images?: string[]) => void;
  send: (threadId: string, text: string, images: string[], choice?: RunChoice) => Promise<void>;
  stop: (threadId: string) => void;
  undoTurn: (threadId: string, turnId: string) => Promise<void>;
  remove: (threadId: string) => void;
  rename: (threadId: string, title: string) => void;
  /** Next turn starts a fresh engine session (long worker runs keep their memory in files). */
  resetSession: (threadId: string) => void;
}

/** Non-reactive per-thread runtime: stop flag and file versions read by the agent. */
const runtime = new Map<string, { stopped: boolean; versions: Map<string, string>; cfg: AgentConfig; style: string[]; knowledge: string; krefs: string[] }>();
const rt = (id: string) => {
  let r = runtime.get(id);
  if (!r) runtime.set(id, (r = { stopped: false, versions: new Map(), cfg: DEFAULT_CONFIG, style: [], knowledge: "", krefs: [] }));
  return r;
};


/** Shas that ended a crashed session as "running" become stopped/cancelled. */
function sanitize(t: ChatThread): ChatThread {
  return {
    ...t,
    busy: false,
    turns: t.turns.map((u) => (u.status === "running" ? { ...u, status: "stopped" as const } : u)),
    messages: t.messages.map((m) => (m.kind === "tool" && m.status === "running" ? { ...m, status: "cancelled" as const } : m)),
  };
}

export const EVIDENCE_PREFIX = "Resultado visual:";
/** Automatic follow-up when a turn changed files but left nothing to see. */
const evidencePrompt = () =>
  `${EVIDENCE_PREFIX} has cambiado el proyecto pero no has dejado vídeo ni imagen en $LEMON_PREVIEW. Sin cambiar nada más, graba ahora cómo ha quedado lo que acabas de hacer (vídeo si hay movimiento o comportamiento, imagen PNG si es estático), con la escena afectada cargada y la cámara donde se vea el cambio. Responde en una línea.`;


// Draft keystrokes and queue updates keep the same thread collection.
let cachedThreads: ChatState["threads"] | undefined;
let cachedSnapshot: Pick<ChatState, "threads"> | undefined;
function persistedThreads(s: ChatState) {
  if (cachedThreads === s.threads && cachedSnapshot) return cachedSnapshot;
  cachedThreads = s.threads;
  cachedSnapshot = {
    threads: Object.fromEntries(
      Object.entries(s.threads).map(([id, t]) => [id, { ...t, busy: false, messages: t.messages.slice(-KEEP_MESSAGES), turns: t.turns.slice(-KEEP_TURNS) }]),
    ),
  };
  return cachedSnapshot;
}

export const useChats = create<ChatState>()(
  persist(
    (set, get) => {
      const patchThread = (id: string, fn: (t: ChatThread) => ChatThread) =>
        set((s) => (s.threads[id] ? { threads: { ...s.threads, [id]: fn(s.threads[id]!) } } : s));
      const addMsg = (id: string, m: ChatMessage) => patchThread(id, (t) => ({ ...t, messages: [...t.messages, m] }));
      const patchMsg = (id: string, msgId: string, fn: (m: ChatMessage) => ChatMessage) =>
        patchThread(id, (t) => ({ ...t, messages: t.messages.map((m) => (m.id === msgId ? fn(m) : m)) }));
      const patchTurn = (id: string, turnId: string, p: Partial<Turn>) =>
        patchThread(id, (t) => ({ ...t, turns: t.turns.map((u) => (u.id === turnId ? { ...u, ...p } : u)) }));
      const isBusy = (id: string) => !!get().threads[id]?.busy;

      const rootsOf = (projectId: string): Roots => ({
        game: projectId || null,
        studio: useSettings.getState().studioPath || null,
      });

      async function snapshots(roots: Roots) {
        const out: { repo: string; before: string }[] = [];
        let failed = false;
        for (const repo of [roots.game, roots.studio]) {
          if (!repo) continue;
          try {
            out.push({ repo, before: await checkpoint.snapshot(repo) });
          } catch {
            failed = true;
          }
        }
        return { out, failed };
      }

      /** Runs one turn on Codex (ChatGPT plan): streams its events into the thread as chat messages. */
      async function runCodexTurn(threadId: string, turnId: string, text: string, images: string[], choice: RunChoice): Promise<Turn["status"]> {
        const th = () => get().threads[threadId]!;
        const roots = rootsOf(th().projectId);
        if (!roots.game) throw new Error("Abre un proyecto para usar el asistente");
        const rules = [renderRules(rt(threadId).cfg), rt(threadId).knowledge, sessionsPrompt(th(), sessionsOf(get().threads, th()))].filter(Boolean).join("\n\n");
        let prompt = `<reglas_del_proyecto>\n${rules}\n</reglas_del_proyecto>\n\n${text}`;
        if (!th().codexSession) {
          // First turn: give Codex the same project context the API assistant gets.
          const agent = findAgent(th().agentId);
          const game = await currentGame(roots.game).catch(() => null);
          const instructions = await buildInstructions(agent, roots, game?.slug, { gameName: projectName(roots.game), gameSlug: game?.slug, studio: !!roots.studio });
          prompt = `<contexto_lemon_engine>\n${instructions}\n</contexto_lemon_engine>\n\n${prompt}`;
        }
        const runId = uid();
        set((s) => ({ runIds: { ...s.runIds, [threadId]: runId } }));
        const cards = new Map<string, string>();
        const model = choice.model || null;
        let failed = false;
        const preview = await previews.prepare(roots.game, threadId, turnId).catch(() => null);
        const exit = await codex.run(
          { runId, root: roots.game, studio: roots.studio, prompt, images, model, effort: choice.effort, fast: choice.fast, session: th().codexSession ?? null, godot: await ensureGodot().catch(() => null), preview, imageModel: resolveModel({ role: "sprites" }, useSettings.getState().models) },
          (line) => {
            for (const op of codexOps(line, roots.game!)) {
              if (op.op === "session") patchThread(threadId, (x) => ({ ...x, codexSession: op.id }));
              else if (op.op === "assistant") addMsg(threadId, { id: uid(), kind: "assistant", text: op.text, model: `codex:${model ?? "predeterminado"}`, at: Date.now(), turnId });
              else if (op.op === "error") { failed = true; addMsg(threadId, { id: uid(), kind: "error", at: Date.now(), text: op.text }); }
              else {
                const existing = cards.get(op.key);
                const status = op.status;
                if (existing) patchMsg(threadId, existing, (m) => (m.kind === "tool" ? { ...m, status, output: op.output ?? m.output, endedAt: status === "running" ? undefined : Date.now() } : m));
                else {
                  const id = uid();
                  cards.set(op.key, id);
                  addMsg(threadId, { id, kind: "tool", turnId, callId: op.key, name: op.name, args: op.args, status, output: op.output, startedAt: Date.now(), endedAt: status === "running" ? undefined : Date.now() });
                }
              }
            }
          },
        );
        await showPreview(threadId, turnId, roots.game, preview);
        if (exit.killed || rt(threadId).stopped) return "stopped";
        if (exit.code !== 0 && !failed) {
          addMsg(threadId, { id: uid(), kind: "error", at: Date.now(), text: exit.stderr.trim().split("\n").filter((l) => !/approval|TUI|Reading additional input/.test(l)).slice(-4).join("\n") || `Codex terminó con código ${exit.code}` });
          failed = true;
        }
        return failed ? "error" : "done";
      }

      /** After a turn: the result card (videos turned from frames, images, proposed files), if the agent left any. */
      async function showPreview(threadId: string, turnId: string, root: string, dir: string | null) {
        if (!dir) return;
        const p = await previews.collect(root, dir).catch(() => null);
        if (!p || (!p.media.length && !p.files.length && !p.errors.length)) return;
        addMsg(threadId, { id: uid(), kind: "preview", turnId, at: Date.now(), root, dir: p.dir, media: p.media, files: p.files, errors: p.errors });
      }

      /** Runs one turn on Claude Code (Anthropic account), streamed into the thread exactly like Codex. */
      async function runClaudeTurn(threadId: string, turnId: string, text: string, images: string[], choice: RunChoice): Promise<Turn["status"]> {
        const th = () => get().threads[threadId]!;
        const roots = rootsOf(th().projectId);
        if (!roots.game) throw new Error("Abre un proyecto para usar el asistente");
        const rules = [renderRules(rt(threadId).cfg), rt(threadId).knowledge, sessionsPrompt(th(), sessionsOf(get().threads, th()))].filter(Boolean).join("\n\n");
        let prompt = `<reglas_del_proyecto>\n${rules}\n</reglas_del_proyecto>\n\n${text}`;
        if (!th().claudeSession) {
          // First turn: the same project context the other engines get.
          const agent = findAgent(th().agentId);
          const game = await currentGame(roots.game).catch(() => null);
          const instructions = await buildInstructions(agent, roots, game?.slug, { gameName: projectName(roots.game), gameSlug: game?.slug, studio: !!roots.studio });
          prompt = `<contexto_lemon_engine>\n${instructions}\n</contexto_lemon_engine>\n\n${prompt}`;
        }
        const runId = uid();
        set((s) => ({ runIds: { ...s.runIds, [threadId]: runId } }));
        const cards = new Map<string, string>();
        const model = choice.model || null;
        const parse = claudeParser(roots.game);
        let failed = false;
        const preview = await previews.prepare(roots.game, threadId, turnId).catch(() => null);
        const exit = await claude.run(
          { runId, root: roots.game, studio: roots.studio, prompt, images, model, effort: choice.effort ?? null, session: th().claudeSession ?? null, apiKey: choice.engine === "claudeApi", godot: await ensureGodot().catch(() => null), preview, imageModel: resolveModel({ role: "sprites" }, useSettings.getState().models) },
          (line) => {
            for (const op of parse(line)) {
              if (op.op === "session") patchThread(threadId, (x) => ({ ...x, claudeSession: op.id }));
              else if (op.op === "limits") useClaudeLimits.getState().set(op.limits);
              else if (op.op === "assistant") addMsg(threadId, { id: uid(), kind: "assistant", text: op.text, model: `claude:${model ?? "predeterminado"}`, at: Date.now(), turnId });
              else if (op.op === "error") { failed = true; addMsg(threadId, { id: uid(), kind: "error", at: Date.now(), text: op.text }); }
              else {
                const existing = cards.get(op.key);
                const status = op.status;
                if (existing) patchMsg(threadId, existing, (m) => (m.kind === "tool" ? { ...m, status, output: op.output ?? m.output, endedAt: status === "running" ? undefined : Date.now() } : m));
                else {
                  const id = uid();
                  cards.set(op.key, id);
                  addMsg(threadId, { id, kind: "tool", turnId, callId: op.key, name: op.name, args: op.args, status, output: op.output, startedAt: Date.now(), endedAt: status === "running" ? undefined : Date.now() });
                }
              }
            }
          },
        );
        await showPreview(threadId, turnId, roots.game, preview);
        if (exit.killed || rt(threadId).stopped) return "stopped";
        if (exit.code !== 0 && !failed) {
          // A resumed session that no longer exists: start a fresh one next time.
          if (/No conversation found|session/i.test(exit.stderr)) patchThread(threadId, (x) => ({ ...x, claudeSession: undefined }));
          addMsg(threadId, { id: uid(), kind: "error", at: Date.now(), text: exit.stderr.trim().split("\n").filter((l) => !/^Warning: this sign-in/.test(l)).slice(-4).join("\n") || `Claude terminó con código ${exit.code}` });
          failed = true;
        }
        return failed ? "error" : "done";
      }

      async function runTurn(threadId: string, turnId: string, firstInput: unknown[], choice: RunChoice) {
        const th = () => get().threads[threadId]!;
        const r = rt(threadId);
        const settings = useSettings.getState();
        const agent = findAgent(th().agentId);
        const model = choice.model;
        const roots = rootsOf(th().projectId);
        const path = th().projectId;
        const game = path ? await currentGame(path).catch(() => null) : null;
        const instructions = `${await buildInstructions(agent, roots, game?.slug, { gameName: projectName(path), gameSlug: game?.slug, studio: !!roots.studio })}\n\n${renderRules(r.cfg)}\n\n${r.knowledge ? `${r.knowledge}\n\n` : ""}${sessionsPrompt(th(), sessionsOf(get().threads, th()))}`;
        const ctxBase = {
          style: r.style,
          threadId, turnId, roots, versions: r.versions, timeoutSec: settings.commandTimeoutSec,
          godot: settings.godotPath || null, spritesModel: resolveModel({ role: "sprites" }, settings.models),
          isBusy, ownerName: (t: string) => findAgent(get().threads[t]?.agentId ?? "").name,
        };

        let input = firstInput;
        let prev = th().lastResponseId;
        let retried = false;
        let status: Turn["status"] = "done";
        for (let round = 0; round < MAX_ROUNDS + 1; round++) {
          if (r.stopped) { status = "stopped"; break; }
          if (round === MAX_ROUNDS) {
            addMsg(threadId, { id: uid(), kind: "error", at: Date.now(), text: "Límite de 40 pasos alcanzado; escribe «continúa» para seguir" });
            status = "error";
            break;
          }
          let msgId: string | null = null;
          let pendingText = "";
          let timer: number | undefined;
          const flushText = () => {
            window.clearTimeout(timer);
            timer = undefined;
            const chunk = pendingText;
            pendingText = "";
            if (!chunk) return;
            if (!msgId) {
              msgId = uid();
              addMsg(threadId, { id: msgId, kind: "assistant", text: chunk, model, at: Date.now(), turnId });
            } else {
              patchMsg(threadId, msgId, (m) => (m.kind === "assistant" ? { ...m, text: m.text + chunk } : m));
            }
          };
          const res = await openai.chat(
            { threadId, model, effort: choice.effort, fast: choice.fast, instructions, input, previousResponseId: prev ?? null, tools: TOOL_DEFS },
            (d) => {
              pendingText += d;
              timer ??= window.setTimeout(flushText, 50);
            },
          ).finally(flushText);
          if (res.error) {
            if (res.error === "previous_response_not_found" && !retried) {
              retried = true;
              prev = undefined;
              input = firstInput;
              patchThread(threadId, (t) => ({ ...t, lastResponseId: undefined, messages: [...t.messages, { id: uid(), kind: "note", at: Date.now(), text: "Conversación reiniciada" }] }));
              round--;
              continue;
            }
            if (r.stopped) status = "stopped";
            else {
              status = "error";
              addMsg(threadId, { id: uid(), kind: "error", at: Date.now(), text: res.error });
            }
            break;
          }
          if (res.toolCalls.length === 0) {
            patchThread(threadId, (t) => ({ ...t, lastResponseId: res.responseId ?? undefined }));
            break;
          }
          const results: { callId: string; output: string; see?: string }[] = [];
          for (const call of res.toolCalls) {
            if (r.stopped) break;
            const id = uid();
            const args = parseToolArgs(call.arguments);
            addMsg(threadId, { id, kind: "tool", turnId, callId: call.callId, name: call.name as ToolName, args: args ?? {}, status: "running", startedAt: Date.now() });
            const out = args
              ? await runTool(
                  {
                    ...ctxBase,
                    onOutput: (c) => patchMsg(threadId, id, (m) => (m.kind === "tool" ? { ...m, output: (m.output ?? "") + c } : m)),
                    setRunId: (rid) => {
                      set((s) => ({ runIds: { ...s.runIds, [threadId]: rid } }));
                      if (rid && rt(threadId).stopped) void exec.kill(rid); // Stop arrived before the id was known
                    },
                  },
                  call.name as ToolName,
                  args,
                )
              : { ok: false, output: "Argumentos JSON no válidos" };
            const finalStatus = r.stopped ? "cancelled" : out.ok ? "ok" : "error";
            patchMsg(threadId, id, (m) => (m.kind === "tool" ? { ...m, status: finalStatus, output: out.output, image: out.image, endedAt: Date.now() } : m));
            results.push({ callId: call.callId, output: out.output, see: out.see });
          }
          if (r.stopped) { status = "stopped"; break; }
          prev = res.responseId ?? undefined;
          input = toolOutputsInput(results);
        }
        return status;
      }

      return {
        threads: {},
        drafts: {},
        queues: {},
        runIds: {},
        newThread: (projectId, agentId, opts) => {
          const id = uid();
          const now = Date.now();
          set((s) => ({ threads: { ...s.threads, [id]: { id, projectId, agentId, title: opts?.title ?? "Nueva conversación", messages: [], turns: [], busy: false, updatedAt: now, createdAt: now, group: opts?.group ?? id, ...(opts?.worker ? { worker: true } : {}), ...(opts?.model ? { model: opts.model } : {}) } } }));
          return id;
        },
        setModel: (id, model) => patchThread(id, (t) => ({ ...t, model })),
        setFocus: (id, focus) => patchThread(id, (t) => ({ ...t, focus })),
        rename: (id, title) => patchThread(id, (t) => ({ ...t, title: title.trim() || t.title })),
        resetSession: (id) => patchThread(id, (t) => ({ ...t, codexSession: undefined, claudeSession: undefined, lastResponseId: undefined })),
        setEffort: (id, key, value) => patchThread(id, (t) => ({ ...t, efforts: { ...t.efforts, [key]: value } })),
        setAgent: (id, agentId) => patchThread(id, (t) => ({ ...t, agentId, lastResponseId: undefined })),
        setEngine: (id, engine) => patchThread(id, (t) => ({ ...t, engine })),
        setDraft: (id, draft) => set((s) => ({ drafts: { ...s.drafts, [id]: draft } })),
        unqueue: (threadId, id, toDraft) =>
          set((s) => {
            const q = s.queues[threadId] ?? [];
            const m = q.find((x) => x.id === id);
            const drafts = toDraft && m ? { ...s.drafts, [threadId]: { text: m.text, images: m.images } } : s.drafts;
            return { queues: { ...s.queues, [threadId]: q.filter((x) => x.id !== id) }, drafts };
          }),
        addToComposer: (id, text, images = []) =>
          set((s) => {
            const d = s.drafts[id] ?? { text: "", images: [] };
            return { drafts: { ...s.drafts, [id]: { text: d.text ? `${d.text}\n${text}` : text, images: [...d.images, ...images].slice(0, 10) } } };
          }),

        send: async (threadId, text, images, queued) => {
          const t = get().threads[threadId];
          if (!t || (!text.trim() && images.length === 0)) return;
          const settings = useSettings.getState();
          const engine = usableEngine(t.engine, settings.engine);
          const model = engineModel(engine, findAgent(t.agentId), settings);
          const choice = queued ?? effortOptions(engine, model, t.agentId, useCodexStatus.getState().status, t.efforts).choice;
          if (t.busy) {
            set((s) => ({
              queues: { ...s.queues, [threadId]: [...(s.queues[threadId] ?? []), { id: uid(), text, images, choice }] },
              drafts: clearSent(s.drafts, threadId, text, images),
            }));
            return;
          }
          const r = rt(threadId);
          r.stopped = false;
          // Turns another engine answered in this chat, so the one answering now can follow along.
          const handoff = engineHandoff(t.messages, choice.engine);
          const sent = handoff ? `${handoff}\n\n${text}` : text;
          const turnId = uid();
          const now = Date.now();
          const roots = rootsOf(t.projectId);
          patchThread(threadId, (x) => ({
            ...x,
            busy: true,
            title: x.messages.some((m) => m.kind === "user") || x.title !== "Nueva conversación" ? x.title : text.trim().slice(0, 48) || "Nueva conversación",
            updatedAt: Date.now(),
            messages: [...x.messages, { id: uid(), kind: "user", text, images, choice, at: now }],
            turns: [...x.turns, { id: turnId, startedAt: now, status: "running", checkpoints: [] }],
          }));
          // Only the composer's own send empties it: a queued message starting (or a remote/worker
          // send) must not wipe what the user is typing meanwhile.
          set((s) => ({ drafts: clearSent(s.drafts, threadId, text, images) }));

          const loaded = roots.game ? await loadAgentConfig(roots.game) : DEFAULT_CONFIG;
          // The personal library's (latest) version of a rule set wins over the project's snapshot.
          const lib = useRuleLibrary.getState().rules;
          r.cfg = { ...loaded, custom: [...activeCustom(lib, loaded.presets), ...(loaded.custom ?? []).filter((c) => !lib.some((l) => l.id === c.id))] };
          // Intelligent Plus: what the team's references taught, for every turn (chat and workers).
          const kitems = roots.game ? await loadKnowledge(roots.game).catch(() => []) : [];
          r.knowledge = knowledgeBlock(kitems);
          r.krefs = activeRefPaths(kitems, 6);
          const snap = await snapshots(roots);
          patchTurn(threadId, turnId, { checkpoints: snap.out });
          if (snap.failed) addMsg(threadId, { id: uid(), kind: "note", at: Date.now(), text: "Sin git: no se podrá deshacer" });

          let status: Turn["status"] = "error";
          try {
            const [previews, ownStyle, krefs] = await Promise.all([modelImages(roots.game, images), projectStyle(roots.game, r.cfg.style), modelImages(roots.game, r.krefs.map((p) => `media:image/${p}`))]);
            // The studied references' style frames travel with the global style images.
            const style = [...ownStyle, ...krefs].slice(0, 14);
            r.style = style;
            const styleLead = style.length
              ? [{ type: "input_text", text: "Las imágenes anteriores son el estilo de arte global del proyecto. Míralas antes de escribir cualquier prompt de arte, sprite, fondo o interfaz. No lo reduzcas a una palabra como «anime»." }]
              : [];
            const firstInput = [{ role: "user", content: [...style.map((u) => ({ type: "input_image", image_url: u })), ...styleLead, { type: "input_text", text: sent }, ...previews.map((u) => ({ type: "input_image", image_url: u }))] }];
            status = choice.engine === "codex" ? await runCodexTurn(threadId, turnId, sent, [...style, ...previews], choice)
              : isClaude(choice.engine) ? await runClaudeTurn(threadId, turnId, sent, [...style, ...previews], choice)
              : await runTurn(threadId, turnId, firstInput, choice);
          } catch (e) {
            addMsg(threadId, { id: uid(), kind: "error", at: Date.now(), text: String(e) });
          }

          if (status === "stopped") addMsg(threadId, { id: uid(), kind: "note", at: Date.now(), text: "Respuesta detenida por ti." });
          // Close the turn: after-snapshots and change count make it undoable.
          const checkpoints = get().threads[threadId]?.turns.find((u) => u.id === turnId)?.checkpoints ?? [];
          let files = 0;
          const closed = [];
          for (const c of checkpoints) {
            try {
              const after = await checkpoint.snapshot(c.repo);
              const changed = await checkpoint.changes(c.repo, c.before, after);
              files += changed.length;
              closed.push({ ...c, after });
            } catch {
              closed.push(c);
            }
          }
          releaseAll(threadId);
          patchThread(threadId, (x) => ({ ...x, busy: false }));
          patchTurn(threadId, turnId, { status, endedAt: Date.now(), checkpoints: closed, files });
          if (!get().threads[threadId]?.worker) void notify("El asistente ha terminado", files ? `${files} archivos cambiados en ${projectName(get().threads[threadId]?.projectId ?? null)}` : projectName(get().threads[threadId]?.projectId ?? null));
          set((s) => ({ runIds: { ...s.runIds, [threadId]: null } }));
          // Every turn that changed the project ends with something to see: if the agent left no
          // video or image, ask it once (first in line) to record the result.
          const after = get().threads[threadId];
          const sentText = after?.messages.filter((m) => m.kind === "user").at(-1);
          const shown = after?.messages.some((m) => m.kind === "preview" && m.turnId === turnId && m.media.length > 0);
          if (status === "done" && files > 0 && !shown && after && isDockChat(after) && !(sentText?.kind === "user" && sentText.text.startsWith(EVIDENCE_PREFIX))) {
            set((s) => ({ queues: { ...s.queues, [threadId]: [{ id: uid(), text: evidencePrompt(), images: [], choice }, ...(s.queues[threadId] ?? [])] } }));
          }
          // Next queued message, unless the user stopped this turn (then the queue waits for them).
          const next = status !== "stopped" ? get().queues[threadId]?.[0] : undefined;
          if (next) {
            set((s) => ({ queues: { ...s.queues, [threadId]: (s.queues[threadId] ?? []).slice(1) } }));
            void get().send(threadId, next.text, next.images, next.choice);
          }
        },

        stop: (threadId) => {
          const t = get().threads[threadId];
          if (!t?.busy) return;
          rt(threadId).stopped = true;
          void openai.cancel(threadId);
          const runId = get().runIds[threadId];
          if (runId) { void exec.kill(runId); void codex.kill(runId).catch(() => undefined); void claude.kill(runId).catch(() => undefined); }
          patchThread(threadId, (x) => ({ ...x, messages: x.messages.map((m) => (m.kind === "tool" && m.status === "running" ? { ...m, status: "cancelled" as const } : m)) }));
        },

        undoTurn: async (threadId, turnId) => {
          const t = get().threads[threadId];
          const turn = t?.turns.find((u) => u.id === turnId);
          if (!t || !turn || turn.undone || t.busy) return;
          const plan: { repo: string; before: string; changes: Change[] }[] = [];
          try {
            for (const c of turn.checkpoints) {
              const after = c.after ?? (await checkpoint.snapshot(c.repo));
              const changes = await checkpoint.changes(c.repo, c.before, after);
              if (changes.length) plan.push({ repo: c.repo, before: c.before, changes });
            }
          } catch (e) {
            toast({ kind: "error", title: "No se pudo calcular el deshacer", detail: String(e) });
            return;
          }
          if (plan.length === 0) {
            patchTurn(threadId, turnId, { undone: true });
            return;
          }
          const others = Object.values(get().threads).some((x) => x.id !== threadId && x.busy);
          const later = t.turns.some((u) => u.id !== turnId && !u.undone && u.startedAt > turn.startedAt && (u.files ?? 0) > 0);
          const list = plan.flatMap((p) => p.changes.map((c) => `${c.status} ${c.path}`)).slice(0, 30).join("\n");
          const ok = await confirmDialog({
            title: "Deshacer cambios del agente",
            message: `Se revertirán estos archivos:\n${list}${others ? "\n\nOtros agentes están trabajando; también se revertirán estos archivos si los tocaron." : ""}${later ? "\n\nAtención: turnos posteriores también modificaron archivos; si tocaron estos mismos, sus cambios se perderán." : ""}`,
            okLabel: "Deshacer",
          });
          if (!ok) return;
          try {
            for (const p of plan) await checkpoint.restore(p.repo, p.before, p.changes);
            patchTurn(threadId, turnId, { undone: true });
          } catch (e) {
            toast({ kind: "error", title: "No se pudo deshacer", detail: String(e) });
          }
        },

        remove: (threadId) => {
          if (get().threads[threadId]?.busy) get().stop(threadId);
          runtime.delete(threadId);
          set((s) => {
            const { [threadId]: _t, ...threads } = s.threads;
            const { [threadId]: _d, ...drafts } = s.drafts;
            return { threads, drafts };
          });
        },
      };
    },
    {
      skipHydration: true,
      storage: deferredStorage<Pick<ChatState, "threads">>(),
      name: "lemon.chats",
      partialize: persistedThreads,
      merge: (persisted, current) => {
        const p = persisted as { threads?: Record<string, ChatThread> } | undefined;
        const threads = Object.fromEntries(Object.entries(p?.threads ?? {}).map(([id, t]) => [id, interrupted(sanitize(t))]));
        return { ...current, threads };
      },
    },
  ),
);

export const isChatBusy = (id: string) => !!useChats.getState().threads[id]?.busy;
