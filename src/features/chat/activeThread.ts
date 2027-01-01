import { useLibrary } from "../library/libraryStore";
import { useUi } from "../../stores/uiStore";
import { useChats } from "./chatStore";
import { isDockChat } from "./sessions";

/** Thread shown in the assistant dock for the open project, created on demand. */
export function ensureThread(project = useLibrary.getState().current): string | undefined {
  if (!project) return undefined;
  const ui = useUi.getState();
  const chats = useChats.getState();
  const id = ui.activeThread[project];
  if (id && chats.threads[id] && isDockChat(chats.threads[id]!)) return id;
  const latest = Object.values(chats.threads).filter((t) => t.projectId === project && isDockChat(t)).at(-1);
  const next = latest?.id ?? chats.newThread(project, "general");
  ui.setThread(project, next);
  return next;
}

/** Adds a parallel session to the active chat (same group) and focuses it. */
export function newSession(project = useLibrary.getState().current): string | undefined {
  if (!project) return undefined;
  const chats = useChats.getState();
  const cur = chats.threads[useUi.getState().activeThread[project] ?? ""];
  if (!cur) return newThread(project);
  const group = cur.group ?? cur.id;
  const n = Object.values(chats.threads).filter((t) => t.projectId === project && (t.group ?? t.id) === group).length + 1;
  const id = chats.newThread(project, cur.agentId, { group, title: `Sesión ${n}` });
  if (cur.engine) chats.setEngine(id, cur.engine); // a parallel session keeps the chat's engine
  useUi.getState().setThread(project, id);
  return id;
}

/**
 * "Enviar ya" while the chat is busy: runs the message right away in a new parallel session of
 * the same chat (same engine and effort, the chosen agent) instead of queueing it. The user stays
 * where they are; the new session's tab shows it working.
 */
export function sendParallel(threadId: string, agentId: string, text: string, images: string[]): string | undefined {
  const chats = useChats.getState();
  const cur = chats.threads[threadId];
  if (!cur || (!text.trim() && !images.length)) return undefined;
  const group = cur.group ?? cur.id;
  const title = text.trim().split("\n")[0]!.slice(0, 32) || "Sesión en paralelo";
  const id = chats.newThread(cur.projectId, agentId, { group, title });
  if (cur.engine) chats.setEngine(id, cur.engine);
  for (const [k, v] of Object.entries(cur.efforts ?? {})) chats.setEffort(id, k, v);
  const d = chats.drafts[threadId];
  if (d && d.text === text) chats.setDraft(threadId, { text: "", images: [] });
  void chats.send(id, text, images);
  return id;
}

/** Starts a fresh conversation in the dock. */
export function newThread(project = useLibrary.getState().current): string | undefined {
  if (!project) return undefined;
  const id = useChats.getState().newThread(project, "general");
  useUi.getState().setThread(project, id);
  return id;
}
