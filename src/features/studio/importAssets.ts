/** Any Discord attachment as one portable filename. Images keep their image extension. */
export function discordFileName(filename: string): string {
  const leaf = filename.split(/[\\/]/).pop() ?? "";
  const dot = leaf.lastIndexOf(".");
  const ext = (dot > 0 ? leaf.slice(dot + 1) : "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const stem = (dot > 0 ? leaf.slice(0, dot) : leaf).replace(/[^\p{L}\p{N} _()-]/gu, "_").trim().slice(0, 100);
  const safe = !stem || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem) ? "archivo" : stem;
  return `${safe}.${ext}`;
}

/** Discord names must remain a single, portable image filename. */
export function discordImageName(filename: string, mime: string): string {
  const ext = /^image\/(png|jpeg|webp|gif)$/i.exec(mime)?.[1]?.toLowerCase();
  if (!ext) throw new Error("Formato de imagen no compatible");
  const leaf = filename.split(/[\\/]/).pop() ?? "";
  const stem = leaf.replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N} _()-]/gu, "_").trim().slice(0, 100);
  const safe = !stem || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem) ? "discord" : stem;
  return safe + "." + (ext === "jpeg" ? "jpg" : ext);
}

/** Name that doesn't collide with `existing` (case-insensitive): "x (2)", "x (3).png"… */
export function uniqueName(name: string, existing: string[]): string {
  const taken = new Set(existing.map((e) => e.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let i = 2; ; i++) {
    const n = `${base} (${i})${ext}`;
    if (!taken.has(n.toLowerCase())) return n;
  }
}

/** Skips OS junk, hidden files/folders and data Godot regenerates itself. */
export const importable = (rel: string): boolean =>
  !rel.split("/").some((p) => p.startsWith(".") || /^(thumbs\.db|desktop\.ini)$/i.test(p)) && !rel.endsWith(".import");

/** Folder that receives dropped assets: an existing art/ or assets/, else a new assets/. */
export const importDest = (topLevel: string[]): string =>
  topLevel.find((n) => /^art$/i.test(n)) ?? topLevel.find((n) => /^assets$/i.test(n)) ?? "assets";
