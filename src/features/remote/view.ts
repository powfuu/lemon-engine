import type { ChatMessage, ChatThread } from "../chat/chatStore";
import type { GitStatus } from "../../services/git";
import { parseMediaUrl } from "../studio/media.ts";

/** Previews in lists (one line). */
const CLIP = 480;
/** Chat text keeps its line breaks (Markdown on the phone); long replies are cut, not dropped. */
const ASSISTANT_MAX = 6000;
const USER_MAX = 2000;

export interface PhoneFile { kind: string; name: string; path?: string }
/** A tool step, ready to draw as a compact animated row: "Editó · scenes/main.gd". */
export interface PhoneTool { verb: string; target: string; status: string }
export interface PhoneMessage { id?: string; role: string; text: string; files?: PhoneFile[]; tool?: PhoneTool }
export interface PhoneChat {
  id: string;
  title: string;
  busy: boolean;
  focus: string;
  agent: string;
  preview: string;
  updatedAt: number;
}

/** File the phone can request. Bytes of a data URL never leave the desktop. */
export function phoneFiles(images: string[] | undefined): PhoneFile[] {
  const out: PhoneFile[] = [];
  for (const url of images ?? []) {
    const media = parseMediaUrl(url);
    if (media) {
      out.push({ kind: media.kind, name: media.path.split("/").pop() || "archivo", path: media.path });
      continue;
    }
    if (url.startsWith("data:image/")) out.push({ kind: "image", name: "imagen" });
    else if (url.startsWith("data:video/")) out.push({ kind: "video", name: "vídeo" });
    else if (url.startsWith("data:audio/")) out.push({ kind: "audio", name: "audio" });
    else if (url.startsWith("data:")) out.push({ kind: "file", name: "archivo" });
  }
  return out.slice(0, 10);
}

function previewOf(t: ChatThread): string {
  for (const m of [...t.messages].reverse()) {
    if ((m.kind === "user" || m.kind === "assistant") && m.text.trim() && !m.text.startsWith("data:")) return clip(m.text).slice(0, 90);
  }
  return "";
}

function row(t: ChatThread): PhoneChat {
  return {
    id: t.id,
    title: t.title,
    busy: !!t.busy,
    focus: t.focus ?? "",
    agent: t.agentId,
    preview: previewOf(t),
    updatedAt: t.updatedAt ?? 0,
  };
}

/** Chats of this project, newest first, plus the parallel sessions of the open one. */
export function phoneThread(threads: ChatThread[], project: string, active: string | undefined) {
  const all = threads.filter((t) => t.projectId === project);
  const list = [...all].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, 24);
  const threadId = active && all.some((t) => t.id === active) ? active : list[0]?.id;
  const me = all.find((t) => t.id === threadId);
  const group = me ? (me.group ?? me.id) : "";
  const sessions = me
    ? all.filter((t) => (t.group ?? t.id) === group).sort((a, b) => (a.createdAt ?? a.updatedAt ?? 0) - (b.createdAt ?? b.updatedAt ?? 0))
    : [];
  return { threads: list.map(row), sessions: sessions.map(row), threadId };
}

/** Text the phone can show. Image bytes never leave the desktop. */
export function phoneMessages(messages: ChatMessage[] | undefined): PhoneMessage[] {
  if (!messages) return [];
  const out: PhoneMessage[] = [];
  for (const m of messages) {
    const row = one(m);
    if (row) out.push(row);
  }
  return out.slice(-40);
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const unwrapShell = (c: string) => c.replace(/^\S*(?:zsh|bash|sh)\s+-l?c\s+(['"]?)([\s\S]*)\1$/, "$2");

/** Same wording as the desktop tool cards (ToolCard), kept dependency-free for the phone. */
export function toolLine(name: string, args: Record<string, unknown>, status: string): PhoneTool {
  const run = status === "running";
  const path = str(args.path);
  const pick = (going: string, done: string, target: string): PhoneTool => ({ verb: run ? going : done, target, status });
  switch (name) {
    case "list_files": return pick("Listando", "Listó", path || "/");
    case "read_file": return pick("Leyendo", "Leyó", path);
    case "search_files": return pick("Buscando", "Buscó", `${str(args.query)}${path ? ` en ${path}` : ""}`);
    case "write_file": return pick("Escribiendo", "Escribió", path);
    case "edit_file": return pick("Editando", "Editó", path);
    case "delete_file": return pick("Borrando", "Borró", path);
    case "git": return pick("Git", "Git", `${str(args.action)}`.trim());
    case "view_image": return pick("Mirando", "Miró", str(args.path));
    case "generate_image": return pick("Generando imagen", "Generó imagen", str(args.prompt).slice(0, 80));
    case "run_command": return pick("Ejecutando", "Ejecutó", unwrapShell(str(args.command)).split("\n")[0] ?? "");
    default: return pick(name, name, path);
  }
}

function one(m: ChatMessage): PhoneMessage | null {
  if (m.kind === "tool") {
    const tool = toolLine(m.name, m.args, m.status);
    tool.target = tool.target.slice(0, 160);
    return { id: m.id, role: "tool", text: `${tool.verb} ${tool.target}`.trim(), tool };
  }
  // The phone shows a line for an agent result; its videos stay in the studio.
  if (m.kind === "preview") return { id: m.id, role: "note", text: `Resultado del agente: ${m.media.length} vista(s) previa(s)${m.files.length ? `, ${m.files.length} archivo(s) para importar` : ""}` };
  const text = body(m.text, m.kind === "assistant" ? ASSISTANT_MAX : USER_MAX);
  const files = m.kind === "user" ? phoneFiles(m.images) : [];
  if (!text && !files.length) return null;
  const msg: PhoneMessage = { id: m.id, role: m.kind === "error" ? "note" : m.kind, text };
  if (files.length) msg.files = files;
  return msg;
}

/** Message text for the chat: line breaks kept (Markdown), only cut when very long. */
function body(s: string, max: number): string {
  const t = s.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!t || t.startsWith("data:")) return "";
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

function clip(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (!t || t.startsWith("data:")) return "";
  return t.length > CLIP ? `${t.slice(0, CLIP)}…` : t;
}

export interface PhoneGitFile { path: string; name: string; status: string; staged: boolean; conflicted: boolean; untracked: boolean }
export interface PhoneGit {
  repo: boolean; branch: string; upstream: string; ahead: number; behind: number;
  files: PhoneGitFile[]; staged: number; lastCommit: string;
}

/** Working-tree state the phone can draw: branch, sync counts and changed files. */
export function phoneGit(status: GitStatus | null | undefined): PhoneGit {
  if (!status) return { repo: false, branch: "", upstream: "", ahead: 0, behind: 0, files: [], staged: 0, lastCommit: "" };
  const files: PhoneGitFile[] = (status.files || []).slice(0, 300).map((f) => ({
    path: f.path,
    name: f.path.split("/").pop() || f.path,
    status: f.conflicted ? "!" : f.untracked ? "?" : (f.index && f.index !== "." ? f.index : f.worktree || "M"),
    staged: f.staged,
    conflicted: f.conflicted,
    untracked: f.untracked,
  }));
  return {
    repo: true,
    branch: status.branch || "",
    upstream: status.upstream || "",
    ahead: status.ahead || 0,
    behind: status.behind || 0,
    files,
    staged: files.filter((f) => f.staged).length,
    lastCommit: status.lastCommit ? status.lastCommit.subject : "",
  };
}
