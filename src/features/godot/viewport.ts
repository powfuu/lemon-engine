export interface Size { w: number; h: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Scale = "fit" | 1 | 2;

/** Game resolutions offered in the viewport toolbar ("project" = whatever project.godot says). */
export const RESOLUTIONS: { id: string; label: string; w: number; h: number }[] = [
  { id: "project", label: "Resolución del proyecto", w: 0, h: 0 },
  { id: "720p", label: "1280 × 720 (HD)", w: 1280, h: 720 },
  { id: "1080p", label: "1920 × 1080 (Full HD)", w: 1920, h: 1080 },
  { id: "pixel", label: "640 × 360 (pixel art)", w: 640, h: 360 },
  { id: "mobile", label: "1080 × 1920 (móvil vertical)", w: 1080, h: 1920 },
];

/** Where the game sits inside the viewport: scaled (fit = as big as possible), centred, letterboxed. */
export function fitRect(box: Size, game: Size | null, scale: Scale): Rect {
  if (!game || !game.w || !game.h) return { x: 0, y: 0, w: box.w, h: box.h };
  const fit = Math.min(box.w / game.w, box.h / game.h);
  const s = scale === "fit" ? fit : Math.min(scale, fit);
  const w = Math.round(game.w * s);
  const h = Math.round(game.h * s);
  return { x: Math.round((box.w - w) / 2), y: Math.round((box.h - h) / 2), w, h };
}

/** Message for the in-game bridge (see src-tauri/resources/lemon_bridge.gd). */
export const command = (cmd: "pause" | "step" | "screenshot" | "resolution", args: Record<string, unknown> = {}) => ({ cmd, ...args });
