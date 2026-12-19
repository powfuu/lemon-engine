// Pure (no Tauri imports) so node --test can load it.
const slugify = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");

/** Slug shared by the whole team: `config/name` of project.godot, else the folder name. */
export function gameSlug(projectGodotText: string, folderName: string): string {
  const name = /^config\/name="(.*)"$/m.exec(projectGodotText)?.[1] ?? "";
  return slugify(name) || slugify(folderName) || "juego";
}
