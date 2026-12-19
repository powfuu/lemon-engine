import type { Role } from "./roles";

const DEFAULT_MODEL = "Astra";

const EXCLUDE = /(embedding|whisper|tts|moderation|davinci|babbage|transcribe|realtime|audio|search|computer-use)/i;
const IMAGE = /^(gpt-image|dall-e)/i;
const CHAT = /^(gpt-|chatgpt-|o\d)/i;
const isAstra = (id: string) => /astra/i.test(id);

/** OpenAI model ids usable for a task type: image models for sprites, chat models otherwise. Sorted, newest-looking first. */
export function modelOptions(ids: string[], role: Role): string[] {
  const ok = ids.filter((id) => !EXCLUDE.test(id) && (isAstra(id) || (role === "sprites" ? IMAGE.test(id) : CHAT.test(id) && !IMAGE.test(id))));
  return [...new Set(ok)].sort((a, b) => Number(isAstra(b)) - Number(isAstra(a)) || b.localeCompare(a));
}

/** Keeps the saved choice when still offered; else "Astra" (any id containing it); else the first option. */
export function defaultModel(options: string[], saved?: string): string {
  if (saved && options.includes(saved)) return saved;
  return options.find((o) => o.toLowerCase() === DEFAULT_MODEL.toLowerCase()) ?? options.find(isAstra) ?? options[0] ?? saved ?? DEFAULT_MODEL;
}
