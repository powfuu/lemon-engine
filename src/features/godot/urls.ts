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

/** A running game stays up when hot reload is on. Cold reload, or a game that is not running, starts Godot. */
export const restartsEngine = (hot: boolean, running: boolean, force = false) => force || !hot || !running;

/**
 * Amber "Reinicio pendiente": only without hot reload, where every change waits for a manual
 * restart. With hot reload everything is applied live and the label never shows (what only
 * appears after a restart is a quiet console note). The game never restarts on its own.
 */
export const showsRestartPending = (hot: boolean, pending: string | undefined, status: string) =>
  !hot && !!pending && status === "running";


/** project.godot and native extensions are read when the process starts. Everything else is patched live. */
export const needsProcessRestart = (path: string) =>
  /(^|\/)project\.godot$/i.test(path) || /\.gdextension$/i.test(path);

const BINARY_PATCH = /\.(png|jpe?g|webp|ogg|wav|mp3|glb|gltf|ttf|otf|scn|res)$/i;
/** Scripts and scenes travel as text. Images, audio, fonts and models travel as base64. */
export const patchEncoding = (path: string): "text" | "base64" => (BINARY_PATCH.test(path) ? "base64" : "text");

/** The native game is a real window. Starting it before the viewport is on screen leaves a black frame. */
export const viewportReady = (b: { width: number; height: number; visible: boolean } | null | undefined) =>
  !!b && b.visible && b.width >= 8 && b.height >= 8;

export function liveChange(root: string, file: string) {
  const path = relInside(root, file);
  if (!path || !affectsPreview([path]) || path.split("/").some((part) => part.startsWith("."))) return;
  if (/\.(gd|gdshader)$/i.test(path)) return { path, kind: "text" } as const;
  if (/\.(png|jpe?g|webp)$/i.test(path)) return { path, kind: "image" } as const;
  if (/\.(tscn|tres|godot|scn|res|gdextension|ogg|wav|mp3|glb|gltf|ttf|otf)$/i.test(path)) return { path, kind: "manual" } as const;
}
