import { useStickToBottom } from "../../lib/useStickToBottom";
import { dropZone, toAgent } from "../../features/studio/transfers";
import { AttachmentPreview } from "./AttachmentPreview";
import { FullscreenMedia } from "../ui/FullscreenMedia";
import { assetUrl } from "../../features/studio/assets";
import { mimeFor } from "../../features/studio/media";
import { fs } from "../../services/workspace";
import { openFile } from "../../lib/openFile";
import { invoke } from "@tauri-apps/api/core";
import { useLibrary } from "../../features/library/libraryStore";
import { AnimatePresence, motion } from "framer-motion";
import { rise } from "../../lib/motion";
import { AlertTriangle, Check, Copy, ExternalLink, FileCode2, Gamepad2, ImagePlus, Info, Play, Undo2 } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { explainError } from "../../features/chat/errors";
import { useUi } from "../../stores/uiStore";
import { cn } from "../../lib/cn";
import { projectName } from "../../features/library/libraryStore";
import { createContext, memo, Fragment, useContext, useEffect, useMemo, useRef, useState } from "react";
import { findAgent } from "../../features/agents/seed";
import { useChats, type ChatMessage, type Turn } from "../../features/chat/chatStore";
import { ENGINES } from "../../features/chat/engine";
import { turnProgress } from "../../features/chat/progress";
import { highlight } from "../../lib/syntax";
import type { ID } from "../../types";
import { Composer } from "./Composer";
import { ToolCard, ToolGroup } from "./ToolCard";
import { PreviewCard } from "./PreviewCard";

/** New content rises in with a soft spring. */
const enter = { initial: rise().initial, animate: rise().animate };
/** Messages already in the chat when it opened appear at once; only new ones animate in. */
const InitialIds = createContext<ReadonlySet<string>>(new Set());
const enterFor = (fresh: boolean) => (fresh ? enter : { initial: false as const, animate: rise().animate });

/** Project folder of the chat, so the agent's markdown can show the files it made. */
const ChatRoot = createContext("");

/** A markdown target as a project-relative path (null for web links and paths outside the project). */
function projectRel(root: string, target: string): string | null {
  let t = target.trim().replace(/^<|>$/g, "");
  try { t = decodeURI(t); } catch { /* keep as written */ }
  if (/^[a-z][\w+.-]*:\/\//i.test(t) && !/^file:/i.test(t)) return null;
  t = t.replace(/^file:\/\/\/?/i, "").replace(/\\/g, "/");
  const base = root.replace(/\\/g, "/").replace(/\/+$/, "");
  if (/^([a-z]:)?\//i.test(t)) {
    if (!base || !t.toLowerCase().startsWith(base.toLowerCase() + "/")) return null;
    t = t.slice(base.length + 1);
  }
  t = t.replace(/^\.\//, "");
  return t && !t.split("/").includes("..") ? t : null;
}

/** An image the agent referenced with ![alt](path): a project file or a web URL. Click to enlarge. */
function ChatImage({ target, alt }: { target: string; alt: string }) {
  const root = useContext(ChatRoot);
  const rel = projectRel(root, target);
  const [url, setUrl] = useState(rel ? "" : target);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!rel) { setUrl(target); return; }
    if (!root) return;
    let live = true;
    setFailed(false);
    void (async () => {
      const served = await assetUrl(root, rel).catch(() => "");
      const next = served || `data:${mimeFor(rel)};base64,${await fs.readBase64({ game: root, studio: null }, rel)}`;
      if (live) setUrl(next);
    })().catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [root, rel, target]);
  const name = (rel ?? target).split("/").pop() ?? alt;
  if (failed) return <span className="text-[12px] text-faint">Imagen no encontrada: <code className="font-mono">{rel ?? target}</code></span>;
  return (
    <span className="block">
      {open && url && <FullscreenMedia src={url} name={name} onClose={() => setOpen(false)} />}
      {url
        ? <img src={url} alt={alt} title={rel ? `Abrir ${rel} (zoom)` : alt || name} decoding="async" onClick={() => (rel ? void resolveFile(root, rel).then((r) => openProjectFile(root, r ?? rel)) : setOpen(true))} onError={() => setFailed(true)} className="max-h-[70vh] w-auto max-w-full cursor-zoom-in rounded-lg bg-surface-2/60 object-contain" />
        : <span className="block h-40 w-64 animate-pulse rounded-lg bg-surface-2" />}
      {alt && <span className="mt-1 block text-[11.5px] text-faint">{alt}</span>}
    </span>
  );
}

/** Every file of a project (relative paths), fetched once per project and shared by all messages. */
const fileLists = new Map<string, Promise<string[]>>();
function projectFiles(root: string) {
  let list = fileLists.get(root);
  if (!list) {
    list = invoke<string[]>("project_files", { root }).then((l) => l.map((f) => f.replace(/\\/g, "/")));
    fileLists.set(root, list);
    list.catch(() => fileLists.delete(root));
    window.setTimeout(() => fileLists.delete(root), 15000); // the agent keeps creating files: refresh soon
  }
  return list;
}

/** The project file a name the agent wrote points at: exact path, else a file with that name. */
async function resolveFile(root: string, name: string): Promise<string | null> {
  const rel = projectRel(root, name);
  if (!rel || !root) return null;
  const files = await projectFiles(root);
  const low = rel.toLowerCase();
  const exact = files.find((f) => f.toLowerCase() === low);
  if (exact) return exact;
  const tail = files.filter((f) => f.toLowerCase().endsWith("/" + low)).sort((a, b) => a.length - b.length);
  return tail[0] ?? null;
}

/** Opens a project file in a Lemon Studio tab (code, docs, images…), or with the OS for another project. */
function openProjectFile(root: string, rel: string) {
  if (useLibrary.getState().current === root) useUi.getState().openDoc({ kind: "file", path: rel });
  else void openFile(root, rel);
}

/** A file name in the agent's text: clickable once it is found in the project, plain text otherwise. */
function FileRef({ name, code }: { name: string; code?: boolean }) {
  const root = useContext(ChatRoot);
  const [rel, setRel] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void resolveFile(root, name).then((r) => live && setRel(r), () => undefined);
    return () => { live = false; };
  }, [root, name]);
  const look = code ? "rounded-[5px] bg-surface-2 px-1.5 py-px font-mono text-[11.5px] text-accent/90" : "";
  if (!rel) return code ? <code className={look}>{name}</code> : <>{name}</>;
  return (
    <button type="button" onClick={() => openProjectFile(root, rel)} title={`Abrir ${rel}`} className={cn(look, "cursor-pointer underline decoration-accent/40 underline-offset-2 hover:decoration-accent", !code && "text-accent")}>
      {name}
    </button>
  );
}

/** File-looking words: paths or names with a known extension (scripts, scenes, docs, media). */
const FILE_EXT = "gd|gdshader|gdshaderinc|tscn|tres|scn|res|godot|cfg|ini|cs|md|txt|json|csv|yaml|yml|toml|html|js|ts|png|jpe?g|webp|gif|svg|bmp|ogg|wav|mp3|ttf|otf|glb|gltf|obj|mp4|webm";
const FILE_WORD = new RegExp(`(?<![\\w/.\\\\-])((?:[\\w.-]+[/\\\\])*[\\w-][\\w.-]*\\.(?:${FILE_EXT}))(?![\\w/\\\\-])`, "gi");
const IS_FILE = new RegExp(`^(?:[\\w.-]+[/\\\\])*[\\w-][\\w.-]*\\.(?:${FILE_EXT})$`, "i");

/** Plain text with file names turned into FileRefs. */
function withFiles(text: string, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(FILE_WORD)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    out.push(<FileRef key={`${key}f${i++}`} name={m[1]!} />);
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** [text](target): web links open in the browser, project files in a Lemon Studio tab. */
function MdLink({ label, target }: { label: React.ReactNode; target: string }) {
  const root = useContext(ChatRoot);
  const rel = projectRel(root, target);
  const go = () => {
    if (rel) void resolveFile(root, rel).then((r) => openProjectFile(root, r ?? rel));
    else if (/^https?:\/\//i.test(target)) void openUrl(target);
  };
  return <button type="button" onClick={go} title={rel ?? target} className="text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent">{label}</button>;
}

/** Inline markdown: **bold**, `code`, *italic*, ![image](path), [link](target). */
function inline(text: string, key: string) {
  const out: React.ReactNode[] = [];
  const re = /(!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)|\[[^\]]+\]\([^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(...withFiles(text.slice(last, m.index), `${key}t${i++}`));
    const t = m[0];
    const img = /^!\[([^\]]*)\]\(([^)\s]+)/.exec(t);
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t);
    if (img) out.push(<ChatImage key={`${key}g${i++}`} alt={img[1]!} target={img[2]!} />);
    else if (link) out.push(<MdLink key={`${key}a${i++}`} label={link[1]!} target={link[2]!} />);
    else if (t.startsWith("**")) out.push(<strong key={`${key}b${i++}`} className="font-semibold text-fg">{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`") && IS_FILE.test(t.slice(1, -1).trim())) out.push(<FileRef key={`${key}c${i++}`} name={t.slice(1, -1).trim()} code />);
    else if (t.startsWith("`")) out.push(<code key={`${key}c${i++}`} className="rounded-[5px] bg-surface-2 px-1.5 py-px font-mono text-[11.5px] text-accent/90">{t.slice(1, -1)}</code>);
    else out.push(<em key={`${key}i${i++}`}>{t.slice(1, -1)}</em>);
    last = m.index! + t.length;
  }
  if (last < text.length) out.push(...withFiles(text.slice(last), `${key}t${i}`));
  return out;
}

/** Markdown blocks: headings, bullet/numbered lists, paragraphs. */
function Blocks({ text, k }: { text: string; k: number }) {
  const lines = text.replace(/^\n+|\n+$/g, "").split("\n");
  const out: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const L = list.ordered ? "ol" : "ul";
    out.push(<L key={`l${out.length}`} className={cn("flex flex-col gap-1 pl-5", list.ordered ? "list-decimal" : "list-disc marker:text-accent/70")}>{list.items.map((it, j) => <li key={j}>{inline(it, `${k}-${out.length}-${j}`)}</li>)}</L>);
    list = null;
  };
  let para: string[] = [];
  const flushPara = () => { if (para.length) out.push(<p key={`p${out.length}`} className="whitespace-pre-wrap break-words">{inline(para.join("\n"), `${k}p${out.length}`)}</p>); para = []; };
  for (const l of lines) {
    const h = /^(#{1,4})\s+(.*)/.exec(l);
    const li = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)/.exec(l);
    if (h) { flushPara(); flush(); out.push(<div key={`h${out.length}`} className={cn("font-semibold text-fg", h[1]!.length <= 2 ? "mt-1 text-[14px]" : "text-[13px]")}>{inline(h[2]!, `${k}h${out.length}`)}</div>); }
    else if (li) { flushPara(); const ordered = !!li[2]; if (list && list.ordered !== ordered) flush(); (list ??= { ordered, items: [] }).items.push(li[3]!); }
    else if (!l.trim()) { flushPara(); flush(); }
    else { flush(); para.push(l); }
  }
  flushPara();
  flush();
  return <>{out}</>;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="overflow-hidden rounded-lg bg-term">
      <div className="flex h-7 items-center justify-between border-b border-line-soft px-3 font-mono text-[10px] uppercase tracking-[0.12em] text-faint">
        <span>{lang || "código"}</span>
        <button onClick={() => { void navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1200); }} className="flex items-center gap-1 normal-case tracking-normal text-muted hover:text-fg">
          {copied ? <Check size={11} /> : <Copy size={11} />} {copied ? "Copiado" : "Copiar"}
        </button>
      </div>
      <pre className="selectable overflow-x-auto p-3 font-mono text-[11.5px] leading-relaxed">
        {code.split("\n").map((l, j) => <div key={j}>{l ? highlight(l, lang) : "\u00a0"}</div>)}
      </pre>
    </div>
  );
}

/** Assistant markdown with fenced code blocks. */
/** Chat-style rich text (markdown, clickable project files, images) for other screens. */
export function RichText({ text, root }: { text: string; root: string }) {
  return <ChatRoot.Provider value={root}><Rich text={text} /></ChatRoot.Provider>;
}

function Rich({ text }: { text: string }) {
  const parts = text.split(/```([\w-]*)\n?([\s\S]*?)(?:```|$)/g);
  const out = [];
  for (let i = 0; i < parts.length; i += 3) {
    if (parts[i]?.trim()) out.push(<Blocks key={i} k={i} text={parts[i]!} />);
    if (i + 2 < parts.length) out.push(<CodeBlock key={i + 1} lang={(parts[i + 1] || "").toLowerCase()} code={(parts[i + 2] ?? "").replace(/\n$/, "")} />);
  }
  return <div className="selectable flex flex-col gap-2.5">{out}</div>;
}

function TurnFooter({ threadId, turn }: { threadId: string; turn: Turn }) {
  if (!turn.endedAt || !turn.files) return null;
  const undo = () => void useChats.getState().undoTurn(threadId, turn.id);
  return (
    <div className="flex w-fit items-center gap-2 text-[11.5px] text-faint">
      <FileCode2 size={12} />
      <span>{turn.files} {turn.files === 1 ? "archivo cambiado" : "archivos cambiados"}</span>
      <span aria-hidden className="text-faint">·</span>
      {turn.undone ? (
        <span>Deshecho</span>
      ) : (
        <button type="button" onClick={undo} className="flex items-center gap-1 text-fg-2 hover:text-fg">
          <Undo2 size={11} /> Deshacer
        </button>
      )}
    </div>
  );
}

function ErrorCard({ text }: { text: string }) {
  const e = explainError(text);
  return (
    <motion.div {...enter} className="flex flex-col gap-2 rounded-xl bg-surface p-3.5">
      <div className="flex items-center gap-2 text-[12.5px] font-semibold text-fg"><AlertTriangle size={14} className="text-error" /> {e.title}</div>
      <p className="text-[12px] leading-relaxed text-fg-2">{e.detail}</p>
      <div className="flex flex-wrap items-center gap-2">
        {e.action && (
          <button
            onClick={() => (e.action!.kind === "url" ? void openUrl(e.action!.url!) : useUi.getState().setSettingsOpen(true))}
            className="flex h-7 items-center gap-1.5 rounded-lg bg-fg px-3 text-[12px] font-medium text-bg hover:opacity-90"
          >
            {e.action.label} {e.action.kind === "url" && <ExternalLink size={12} />}
          </button>
        )}
        {e.detail !== text && <details className="text-[11px] text-faint"><summary className="cursor-pointer hover:text-muted">Detalle técnico</summary><p className="selectable mt-1 font-mono">{text}</p></details>}
      </div>
    </motion.div>
  );
}

type ToolMsg = Extract<ChatMessage, { kind: "tool" }>;
type Block = { kind: "tools"; items: ToolMsg[] } | { kind: "msg"; m: ChatMessage };

/** Consecutive tool calls become one block (rendered as a single foldable line). */
function blocks(messages: ChatMessage[]): Block[] {
  const out: Block[] = [];
  for (const m of messages) {
    const last = out.at(-1);
    if (m.kind === "tool" && last?.kind === "tools") last.items.push(m);
    else if (m.kind === "tool") out.push({ kind: "tools", items: [m] });
    else out.push({ kind: "msg", m });
  }
  return out;
}

const StableMessage = memo(Message);
const StableFooter = memo(TurnFooter);
const StableTools = memo(ToolGroup, (a, b) => a.items.length === b.items.length && a.items.every((item, i) => item === b.items[i]));

function Message({ m, root, threadId }: { m: ChatMessage; root: string; threadId: string }) {
  const motionProps = enterFor(!useContext(InitialIds).has(m.id));
  switch (m.kind) {
    case "user":
      return (
        <motion.div {...motionProps} className="ml-auto max-w-[85%] rounded-[18px] bg-surface-2 px-4 py-2.5 text-[13.5px] leading-relaxed text-fg">
          {m.images.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {m.images.map((u, i) => <AttachmentPreview key={i} src={u} root={root} className={u.startsWith("media:video") || u.startsWith("media:audio") || u.startsWith("media:file") ? "" : "h-20 rounded-lg object-cover"} />)}
            </div>
          )}
          <p className="selectable whitespace-pre-wrap break-words">{m.text}</p>
          {m.choice && <div className="mt-1 text-right text-[11px] text-muted">{m.choice.model || ENGINES[m.choice.engine]?.label || "Predeterminado"} · Effort {m.choice.effort ?? "Auto"}{m.choice.fast && " · ⚡ Rápida"}</div>}
        </motion.div>
      );
    case "assistant":
      return <motion.div {...motionProps} className="text-[13.5px] leading-[1.7] text-fg/90"><ChatRoot.Provider value={root}><Rich text={m.text} /></ChatRoot.Provider></motion.div>;
    case "tool":
      return <ToolCard m={m} />;
    case "error":
      return <ErrorCard text={m.text} />;
    case "preview":
      return <motion.div {...motionProps}><PreviewCard m={m} threadId={threadId} /></motion.div>;
    case "note":
      return (
        <motion.div {...motionProps} className="flex items-center gap-1.5 text-[11.5px] text-faint">
          <Info size={12} /> {m.text === "Sin git: no se podrá deshacer" ? "Proyecto sin git: los cambios de esta respuesta no se podrán deshacer" : m.text}
        </motion.div>
      );
  }
}

/** Live row: which step is running and how long it has taken. A percent would be a guess. */
function Thinking({ since, step, label, onStop }: { since: number; step: number; label: string; onStop: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const s = Math.max(0, Math.round((now - since) / 1000));
  const clock = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
  return (
    <motion.div {...enter} exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }} className="flex items-center">
      <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-muted">
        <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-accent" />
        <span className="min-w-0 truncate">Paso {step} · {label}</span>
        <span className="shrink-0 font-mono text-[11px] text-faint">{clock}</span>
        <button onClick={onStop} className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-faint hover:bg-surface-2 hover:text-fg">Detener (Esc)</button>
      </div>
    </motion.div>
  );
}

/** `readOnly`: the log of a background worker (no composer, no welcome). */
export function ChatView({ id, readOnly }: { id: ID; readOnly?: boolean }) {
  const thread = useChats((s) => s.threads[id]);
  const scroller = useRef<HTMLDivElement>(null);
  const onScroll = useStickToBottom(scroller, id);
  const busy = !!thread?.busy;
  const progress = turnProgress(thread);
  // Snapshot per chat: what was already there when it opened does not animate in.
  const initialIds = useMemo(() => new Set((thread?.messages ?? []).map((m) => m.id)), [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!busy) return;
    // Esc stops the assistant only when nothing else is using Esc (palette, menus, modals, full view).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const ui = useUi.getState();
      if (ui.overlays > 0 || ui.settingsOpen || ui.paletteOpen || ui.viewportMax) return;
      useChats.getState().stop(id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, id]);

  // Last message of each turn gets the turn footer.
  const lastOfTurn = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of thread?.messages ?? []) if (m.kind === "assistant" || m.kind === "tool" || m.kind === "preview") map.set(m.turnId, m.id);
    return map;
  }, [thread?.messages]);

  if (!thread) return null;
  const agent = findAgent(thread.agentId);
  const turnById = new Map(thread.turns.map((t) => [t.id, t]));

  return (
    <div {...dropZone((items) => toAgent(items, id))} className="flex h-full flex-col">
      <div
        ref={scroller}
        onScroll={onScroll}
        data-resize-hold
        className="min-h-0 flex-1 overflow-y-auto px-3 py-3"
      >
        <InitialIds.Provider value={initialIds}>
        <div className="mx-auto flex max-w-3xl flex-col gap-3.5">
          {thread.messages.length === 0 && !readOnly && thread.model && (
            <p className="px-4 pt-12 text-center text-[12.5px] leading-relaxed text-muted">Pide aquí los cambios de <span className="text-fg">{thread.model}</span>. La IA edita su código, lo construye y lo ves en el visor.</p>
          )}
          {thread.messages.length === 0 && !readOnly && !thread.model && (
            <div className="flex flex-col items-center gap-5 px-2 pt-12 text-center">
              <div className="grid h-11 w-11 place-items-center rounded-lg bg-surface">
                <Gamepad2 size={20} className="text-fg-2" />
              </div>
              <div>
                <div className="text-[14px] font-semibold text-fg">Nueva conversación · {agent.name}</div>
                <div className="mt-1 text-[12.5px] leading-relaxed text-muted">Escribe qué quieres conseguir en <span className="text-fg-2">{projectName(thread.projectId)}</span>. El asistente trabaja directamente sobre el proyecto.</div>
              </div>
              <ul className="flex w-full max-w-xs flex-col gap-2 text-left text-[12px] text-muted">
                <li className="flex items-center gap-2.5"><FileCode2 size={14} className="shrink-0 text-faint" /> Lee y edita escenas, scripts y recursos</li>
                <li className="flex items-center gap-2.5"><Play size={14} className="shrink-0 text-faint" /> Ejecuta Godot para comprobar los cambios</li>
                <li className="flex items-center gap-2.5"><Undo2 size={14} className="shrink-0 text-faint" /> Cada respuesta se puede deshacer</li>
                <li className="flex items-center gap-2.5"><ImagePlus size={14} className="shrink-0 text-faint" /> Arrastra imágenes, GIF, vídeos o cualquier archivo</li>
              </ul>
            </div>
          )}
          {blocks(thread.messages).map((b) => {
            const lastId = b.kind === "tools" ? b.items.at(-1)!.id : b.m.id;
            // Stable key: a tool group keeps its first id, so new tools extend it instead of remounting it.
            const key = b.kind === "tools" ? b.items[0]!.id : b.m.id;
            const tid = b.kind === "tools" ? b.items[0]!.turnId : b.m.kind === "assistant" || b.m.kind === "preview" ? b.m.turnId : undefined;
            const turn = tid && lastOfTurn.get(tid) === lastId ? turnById.get(tid) : undefined;
            return (
              <Fragment key={key}>
                {b.kind === "tools" ? <StableTools items={b.items} /> : <StableMessage m={b.m} root={thread.projectId} threadId={id} />}
                {turn && <StableFooter threadId={id} turn={turn} />}
              </Fragment>
            );
          })}
          <AnimatePresence>{busy && <Thinking key="thinking" since={thread.turns.at(-1)?.startedAt ?? Date.now()} step={progress?.step ?? 1} label={progress?.label ?? "empezando"} onStop={() => useChats.getState().stop(id)} />}</AnimatePresence>
        </div>
        </InitialIds.Provider>
      </div>
      {!readOnly && (
        <div className="w-full">
          <Composer threadId={id} />
        </div>
      )}
    </div>
  );
}
