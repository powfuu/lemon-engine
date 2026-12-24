import { getCurrentWindow } from "@tauri-apps/api/window";
import { useSettings } from "../../stores/settingsStore";
import { isTauri } from "../../lib/platform";
import { resolveTheme, type ThemeDef } from "./themes";

let current: ThemeDef = resolveTheme("midnight");
const listeners = new Set<(t: ThemeDef) => void>();

export const currentTheme = () => current;
export const onThemeChange = (fn: (t: ThemeDef) => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Mixes two #rrggbb colours: t = 0 → a, 1 → b. */
function mix(a: string, b: string, t: number) {
  const n = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return "#" + [0, 1, 2].map((i) => Math.round(n(a, i) + (n(b, i) - n(a, i)) * t).toString(16).padStart(2, "0")).join("");
}

/** Black or white text that reads on top of the accent colour, whatever it is (some are near-black). */
function onAccent(hex: string): string {
  const n = (i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) || 0;
  const lum = 0.299 * n(0) + 0.587 * n(1) + 0.114 * n(2);
  return lum > 150 ? "#101400" : "#ffffff";
}

/**
 * Light themes read as white, not grey: page and cards are white (cards keep a whisper of the
 * theme's tint), and hover/raised fills stay light but visible. Lines keep the theme's hue.
 */
export function whiten(c: ThemeDef["colors"]): ThemeDef["colors"] {
  const W = "#ffffff";
  return {
    ...c,
    bg: mix(c.bg, W, 0.7),
    "bg-2": W,
    surface: mix(c["surface-2"], W, 0.55),
    "surface-2": mix(c["surface-2"], W, 0.2),
    line: mix(c.line, W, 0.15),
    "line-soft": mix(c.line, W, 0.5),
    term: W,
  };
}

/** Writes the theme's tokens onto :root (Tailwind utilities read them), the window background and terminals. */
let fadeTimer = 0;
let painted = false;

function apply(t: ThemeDef) {
  const root = document.documentElement;
  // Switching themes (not the first paint): fade colours instead of snapping.
  if (painted && current.id !== t.id) {
    root.classList.add("theme-fade");
    window.clearTimeout(fadeTimer);
    fadeTimer = window.setTimeout(() => root.classList.remove("theme-fade"), 420);
  }
  current = t;
  painted = true;
  const colors = t.mode === "light" ? whiten(t.colors) : t.colors;
  for (const [k, v] of Object.entries(colors)) root.style.setProperty(`--color-${k}`, v);
  // Readable text on top of the accent, whatever the theme's accent is (some are near-black).
  root.style.setProperty("--color-on-accent", onAccent(colors.accent));
  root.style.colorScheme = t.mode;
  root.dataset.theme = t.id;
  root.classList.toggle("dark", t.mode === "dark");
  if (isTauri) void getCurrentWindow().setBackgroundColor(colors.bg).catch(() => undefined);
  listeners.forEach((fn) => fn(t));
}

/** Applies the saved theme now and whenever the setting or (for "system") the OS appearance changes. */
export function initTheme() {
  const resolve = () => resolveTheme(useSettings.getState().theme, useSettings.getState());
  apply(resolve());
  useSettings.subscribe((s, prev) => {
    if (s.theme !== prev.theme || s.systemDark !== prev.systemDark || s.systemLight !== prev.systemLight) apply(resolve());
  });
  window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
    if (useSettings.getState().theme === "system") apply(resolve());
  });
}
