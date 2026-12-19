import { useLibrary } from "../library/libraryStore";
import { useUi } from "../../stores/uiStore";
import { useChats } from "./chatStore";

/** Thread shown in the assistant dock for the open project, created on demand. */
export function ensureThread(project = useLibrary.getState().current): string | undefined {
  if (!project) return undefined;
  const ui = useUi.getState();
  const chats = useChats.getState();
  const id = ui.activeThread[project];
  if (id && chats.threads[id]) return id;
  const latest = Object.values(chats.threads).filter((t) => t.projectId === project).at(-1);
  const next = latest?.id ?? chats.newThread(project, "general");
  ui.setThread(project, next);
  return next;
}

/** Starts a fresh conversation in the dock. */
export function newThread(project = useLibrary.getState().current): string | undefined {
  if (!project) return undefined;
  const id = useChats.getState().newThread(project, "general");
  useUi.getState().setThread(project, id);
  return id;
}
