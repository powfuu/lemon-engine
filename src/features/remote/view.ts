import type { ChatMessage, ChatThread } from "../chat/chatStore";
import { parseMediaUrl } from "../studio/media.ts";

const CLIP = 480;

export interface PhoneFile { kind: string; name: string; path?: string }
export interface PhoneChoice { model: string; effort: string; fast: boolean }
export interface PhoneMessage { role: string; text: string; files?: PhoneFile[]; choice?: PhoneChoice }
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

function one(m: ChatMessage): PhoneMessage | null {
  if (m.kind === "tool") {
    const path = typeof m.args.path === "string" ? m.args.path.split("/").pop() : "";
    const text = clip(`${m.name}${path ? ` ${path}` : ""} · ${m.status}`);
    return text ? { role: "tool", text } : null;
  }
  const text = clip(m.text);
  const files = m.kind === "user" ? phoneFiles(m.images) : [];
  if (!text && !files.length) return null;
  const msg: PhoneMessage = { role: m.kind === "error" ? "note" : m.kind, text };
  if (files.length) msg.files = files;
  if (m.kind === "user" && m.choice) msg.choice = { model: m.choice.model || "", effort: m.choice.effort ?? "", fast: !!m.choice.fast };
  return msg;
}

function clip(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (!t || t.startsWith("data:")) return "";
  return t.length > CLIP ? `${t.slice(0, CLIP)}…` : t;
}
