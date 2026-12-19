/** Pure formatting helpers for agent tool output (kept free of Tauri imports so node can test them). */
export const MAX_OUTPUT = 30_000;
export const MAX_READ = 60_000;

export function truncate(text: string, max = MAX_OUTPUT): string {
  return text.length <= max ? text : text.slice(0, max) + "\n…(recortado)";
}

export function formatHits(hits: { path: string; line: number; text: string }[]): string {
  return hits.length ? hits.map((h) => `${h.path}:${h.line}: ${h.text}`).join("\n") : "(sin resultados)";
}

const slug = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export function defaultImagePath(prompt: string, now: number): string {
  const s = slug(prompt).slice(0, 40).replace(/-+$/, "") || "imagen";
  return `assets/sprites/generated/${s}-${now}.png`;
}
