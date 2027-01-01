import type { ChatThread } from "./chatStore";

/** A chat groups parallel sessions; threads created before sessions existed are their own chat. */
export const groupOf = (t: Pick<ChatThread, "id" | "group">) => t.group ?? t.id;

/** Chats listed in the assistant dock, ⌘K and the phone: not background work nor a 3D model's own chat. */
export const isDockChat = (t: Pick<ChatThread, "worker" | "model">) => !t.worker && !t.model;

/** Sessions of `t`'s chat (same project and group), in creation order. */
export const sessionsOf = (threads: Record<string, ChatThread>, t: ChatThread): ChatThread[] =>
  Object.values(threads)
    .filter((x) => x.projectId === t.projectId && groupOf(x) === groupOf(t))
    .sort((a, b) => (a.createdAt ?? a.updatedAt ?? 0) - (b.createdAt ?? b.updatedAt ?? 0));

/** Coordination block for one session when others work in parallel in the same chat. */
export function sessionsPrompt(me: ChatThread, siblings: ChatThread[]): string {
  const others = siblings.filter((s) => s.id !== me.id);
  if (!others.length) return "";
  return [
    "# Sesiones en paralelo",
    `Eres la sesión «${me.title}» de este chat.${me.focus?.trim() ? ` Te encargas de: ${me.focus.trim()}.` : ""}`,
    "Otras sesiones trabajan a la vez en el mismo proyecto:",
    ...others.map((o) => `- «${o.title}»: ${o.focus?.trim() || "sin encargo definido"}${o.busy ? " (trabajando ahora)" : ""}`),
    "No modifiques archivos ni sistemas que correspondan al encargo de otra sesión. Si tu tarea necesita tocarlos, dilo y espera instrucciones.",
  ].join("\n");
}
