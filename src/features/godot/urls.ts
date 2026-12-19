/** Pure helpers for the Godot / Web panels (no Tauri imports: unit-testable). */
export const webBase = (windows: boolean): string => (windows ? "http://lemon.localhost/" : "lemon://localhost/");

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

/** Path of `file` relative to `root` (forward slashes), or null when outside or traversing. */
export function relInside(root: string, file: string): string | null {
  const r = norm(root), f = norm(file);
  if (!f.startsWith(r + "/")) return null;
  const rel = f.slice(r.length + 1);
  return rel.split("/").some((s) => s === ".." || s === "") ? null : rel;
}

const RELOAD = /\.(html|css|js|png|jpe?g|svg)$/i;
export const reloadsGame = (paths: string[]): boolean => paths.some((p) => RELOAD.test(p));

export const collectHtml = (paths: string[]): string[] =>
  paths.filter((p) => /\.html?$/i.test(p) && !p.split("/").includes(".godot"));

export const nativeVisible = (s: { hidden: boolean; tab: string; panelOpen: boolean; mode: string }): boolean =>
  !s.hidden && s.tab === "juego" && s.panelOpen && s.mode !== "web";

/** Ignore editor and import metadata when preparing live changes. */
export const affectsPreview = (paths: string[]): boolean =>
  paths.some((p) => !/(^|[\\/])(\.godot|\.git)([\\/]|$)/.test(p) && !/addons[\\/]lemon_bridge[\\/]/.test(p) && !GENERATED.test(p));

/** Files Godot itself rewrites on launch/export (import metadata, script UIDs, export presets). */
const GENERATED = /(\.import|\.uid|(^|[\\/])export_presets\.cfg)$/;

export function liveChange(root: string, file: string) {
  const path = relInside(root, file);
  if (!path || !affectsPreview([path]) || path.split("/").some((part) => part.startsWith("."))) return;
  if (/\.(gd|gdshader)$/i.test(path)) return { path, kind: "text" } as const;
  if (/\.(png|jpe?g|webp)$/i.test(path)) return { path, kind: "image" } as const;
  if (/\.(tscn|tres|godot|scn|res|gdextension|ogg|wav|mp3|glb|gltf|ttf|otf)$/i.test(path)) return { path, kind: "manual" } as const;
}
