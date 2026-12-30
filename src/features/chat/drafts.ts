import type { Draft } from "./chatStore";

/**
 * Empties the composer only if it still holds exactly what was sent: a queued message starting,
 * or a remote/worker send, must not wipe what the user is typing meanwhile.
 */
export function clearSent(drafts: Record<string, Draft>, threadId: string, text: string, images: string[]): Record<string, Draft> {
  const d = drafts[threadId];
  if (!d || d.text !== text || d.images.length !== images.length || d.images.some((x, i) => x !== images[i])) return drafts;
  return { ...drafts, [threadId]: { text: "", images: [] } };
}
