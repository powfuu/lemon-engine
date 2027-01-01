import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "./persist";
import type { SectionId, SectionScope } from "../features/sections/sections";

export type BottomTab = "terminal" | "consola" | "discord" | "web" | "git";
export type CenterDoc = { kind: "game" } | { kind: "tests" } | { kind: "assets" } | { kind: "models" } | { kind: "sound" } | { kind: "stories" } | { kind: "drive" } | { kind: "knowledge" } | { kind: "section"; scope: SectionScope; id: SectionId } | { kind: "file"; path: string };
export const docKey = (d: CenterDoc) => (d.kind === "game" || d.kind === "tests" || d.kind === "assets" || d.kind === "models" || d.kind === "sound" || d.kind === "stories" || d.kind === "drive" || d.kind === "knowledge" ? d.kind : d.kind === "file" ? `file:${d.path}` : `${d.scope}:${d.id}`);

interface UiState {
  settingsOpen: boolean;
  leftWidth: number;
  rightWidth: number;
  bottomHeight: number;
  bottomOpen: boolean;
  /** Left Project dock shown. */
  leftOpen: boolean;
  /** Assistant dock (right) shown. */
  rightOpen: boolean;
  /** Bottom panel (consola, terminal, Discord, web, Git) shown as a large floating window. */
  bottomFloat: boolean;
  bottomTab: BottomTab;
  docs: CenterDoc[];
  activeDoc: string;
  /** Active chat thread per project path. */
  activeThread: Record<string, string>;
  discordChannel: string;
  /** Viewport: game resolution preset id, scale, and "maximised" (docks hidden). */
  gameRes: string;
  gameScale: "fit" | 1 | 2;
  viewportMax: boolean;
  /** What fills the center while the game is in its own window. */
  detachedFill: "dock" | "chat";
  /** Blocking overlays (modals/palette): the native game (drawn above the web view) hides while > 0. */
  overlays: number;
  /** Anchored popovers (menus/selects) by id. The game hides only when one overlaps its rect. */
  overlayRects: Record<number, { x: number; y: number; w: number; h: number }>;
  setOverlayRect: (id: number, rect: { x: number; y: number; w: number; h: number } | null) => void;
  /** ⌘K command palette. */
  paletteOpen: boolean;
  /** Per-project agent rules dialog. */
  agentConfigOpen: boolean;
  /** Image to preselect in the spritesheet dialog (set by the Assets browser). */
  sheetSeed: string | null;
  setSheetSeed: (p: string | null) => void;
  setSettingsOpen: (open: boolean) => void;
  set: (p: Partial<Pick<UiState, "leftWidth" | "rightWidth" | "bottomHeight" | "bottomOpen" | "leftOpen" | "rightOpen" | "bottomFloat" | "bottomTab" | "discordChannel" | "gameRes" | "gameScale" | "viewportMax" | "detachedFill">>) => void;
  openDoc: (d: CenterDoc) => void;
  closeDoc: (key: string) => void;
  setActiveDoc: (key: string) => void;
  setThread: (project: string, id: string) => void;
}

const GAME: CenterDoc = { kind: "game" };

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      settingsOpen: false,
      leftWidth: 240,
      rightWidth: 420,
      bottomHeight: 220,
      bottomOpen: true,
      leftOpen: true,
      rightOpen: true,
      bottomFloat: false,
      bottomTab: "consola",
      docs: [GAME],
      activeDoc: "game",
      activeThread: {},
      discordChannel: "",
      gameRes: "project",
      gameScale: "fit",
      viewportMax: false,
      detachedFill: "dock",
      overlays: 0,
      overlayRects: {},
      setOverlayRect: (id, rect) =>
        set((s) => {
          // Measured 5×/s while a popover is open: only a real change may notify (and persist).
          const cur = s.overlayRects[id];
          if (rect ? cur && cur.x === rect.x && cur.y === rect.y && cur.w === rect.w && cur.h === rect.h : !cur) return s;
          const next = { ...s.overlayRects };
          if (rect) next[id] = rect;
          else delete next[id];
          return { overlayRects: next };
        }),
      paletteOpen: false,
      agentConfigOpen: false,
      sheetSeed: null,
      setSheetSeed: (sheetSeed) => set({ sheetSeed }),
      setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
      set: (p) => set(p),
      openDoc: (d) =>
        set((s) => ({ docs: s.docs.some((x) => docKey(x) === docKey(d)) ? s.docs : [...s.docs, d], activeDoc: docKey(d) })),
      closeDoc: (key) =>
        set((s) => {
          if (key === "game") return s;
          const docs = s.docs.filter((d) => docKey(d) !== key);
          return { docs, activeDoc: s.activeDoc === key ? "game" : s.activeDoc };
        }),
      setActiveDoc: (activeDoc) => set({ activeDoc }),
      setThread: (project, id) => set((s) => ({ activeThread: { ...s.activeThread, [project]: id } })),
    }),
    { ...persistOptions, name: "lemon.ui", partialize: ({ settingsOpen: _s, viewportMax: _m, overlays: _o, overlayRects: _or, setOverlayRect: _sor, paletteOpen: _k, agentConfigOpen: _a, sheetSeed: _p, setSheetSeed: _f, ...rest }) => rest },
  ),
);
