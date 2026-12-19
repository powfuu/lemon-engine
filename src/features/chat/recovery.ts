import type { ChatThread } from "./chatStore";

/** A turn still "running" when the app starts was cut by closing the app: close it and say so. */
export function interrupted(t: ChatThread): ChatThread {
  if (!t.turns.some((u) => u.status === "running")) return t;
  return {
    ...t,
    busy: false,
    turns: t.turns.map((u) => (u.status === "running" ? { ...u, status: "stopped" as const, endedAt: u.endedAt ?? Date.now() } : u)),
    messages: [
      ...t.messages.map((m) => (m.kind === "tool" && m.status === "running" ? { ...m, status: "cancelled" as const } : m)),
      { id: `int-${Date.now()}`, kind: "note" as const, at: Date.now(), text: "La respuesta se cortó porque Lemon Engine se cerró. Escribe «continúa» para retomarla." },
    ],
  };
}

