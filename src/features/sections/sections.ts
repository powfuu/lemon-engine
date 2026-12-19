// Pure (no Tauri imports) so node --test can load it.
export type SectionScope = "game" | "global";
export type SectionId = "sprites" | "personajes" | "musica" | "historia" | "avances" | "bugs" | "general";

export const SECTIONS: SectionId[] = ["sprites", "personajes", "musica", "historia", "avances", "bugs", "general"];
export const SECTION_LABEL: Record<SectionId, string> = {
  sprites: "Sprites", personajes: "Personajes", musica: "Música", historia: "Historia", avances: "Avances", bugs: "Bugs", general: "General",
};
export const SCOPE_LABEL: Record<SectionScope, string> = { game: "Juego", global: "Global" };

export const sectionDir = (scope: SectionScope, id: string, slug: string) =>
  scope === "game" ? `@studio/games/${slug}/sections/${id}` : `@studio/sections/${id}`;
/** Key used in lemon-studio.json discord.channels. */
export const sectionKey = (scope: SectionScope, id: string, slug: string) => (scope === "game" ? `games/${slug}/${id}` : `global/${id}`);

export interface SectionFile { scope: SectionScope; section: SectionId; path: string; text: string }

export function buildContext(files: SectionFile[], cap = 24_000): string {
  if (!files.length) return "";
  const rank = (f: SectionFile) => SECTIONS.indexOf(f.section) * 2 + (f.scope === "game" ? 0 : 1);
  const sorted = [...files].sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
  const out = "## Contexto del equipo\n" + sorted.map((f) => `### ${SECTION_LABEL[f.section]} (${SCOPE_LABEL[f.scope]}) · ${f.path}\n${f.text}`).join("\n");
  return out.length > cap ? out.slice(0, cap) + "\n…(recortado)" : out;
}
