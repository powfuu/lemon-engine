import { create } from "zustand";
import { persist } from "zustand/middleware";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { persistOptions } from "../../stores/persist";
import { useSettings } from "../../stores/settingsStore";
import { isTauri, isWindows } from "../../lib/platform";
import { ensureGodot } from "../installer/installer";
import { confirmDialog } from "../../components/ui/ConfirmDialog";
import { reloadsGame, restartsNative, webBase } from "./urls";

export interface NativeBounds { x: number; y: number; width: number; height: number; visible: boolean; top: boolean }
type NativeEvent = { event: "output"; data: string } | { event: "exit"; data: { code: number | null } };

export type GodotMode = "web" | "native" | "integrated";
export const isNativeMode = (m: GodotMode) => m !== "web";

export interface GodotState {
  mode: GodotMode;
  status: "idle" | "exporting" | "running" | "error";
  message?: string;
  webUrl?: string;
  ptyId?: number;
  /** Bumped after each successful export: remounts the game iframe. */
  reloadToken: number;
  /** Bumped when a web asset of the game changes: remounts the Web panel iframe. */
  webReloadToken: number;
  /** Bumped when the studio repo changes on disk (sections/agents/tasks refresh). */
  studioChanged: number;
  /** Last HTML opened in the Web panel, per game root. */
  webFile: Record<string, string>;
  gameRoot: string | null;
  log: string[];
  setMode: (m: GodotMode) => void;
  setWebFile: (root: string, rel: string) => void;
  open: (gameRoot: string | null) => Promise<void>;
  exportWeb: () => Promise<void>;
  reload: () => Promise<void>;
  runNative: () => Promise<void>;
  stop: () => void;
}

let dirty = false;
let lastBounds: NativeBounds | null = null;
let nativeRun = 0;
let restartTimer: ReturnType<typeof setTimeout> | undefined;

/** Called by the panel on every bounds sync; used for (re)starts. */
export const rememberBounds = (b: NativeBounds) => { lastBounds = b; };

const pushLog = (lines: string[]) => useGodot.setState((s) => ({ log: [...s.log, ...lines].slice(-500) }));
let listening = false;

export const useGodot = create<GodotState>()(
  persist(
    (set, get) => ({
      mode: "web",
      status: "idle",
      reloadToken: 0,
      webReloadToken: 0,
      studioChanged: 0,
      webFile: {},
      gameRoot: null,
      log: [],
      setMode: (mode) => {
        if (get().mode === mode) return;
        set({ mode });
        const { gameRoot } = get();
        if (mode === "web") {
          stopNative();
          if (gameRoot) void get().exportWeb();
        } else {
          stopNative();
          set({ status: "idle", webUrl: undefined, message: undefined });
          if (gameRoot) void get().runNative();
        }
      },
      setWebFile: (root, rel) => set((s) => ({ webFile: { ...s.webFile, [root]: rel } })),
      open: async (gameRoot) => {
        stopNative();
        set({ gameRoot, status: "idle", message: undefined, webUrl: undefined });
        if (!isTauri) return;
        void ensureListener();
        const studio = useSettings.getState().studioPath;
        await invoke("watch_start", { roots: [gameRoot, studio].filter(Boolean) }).catch(() => undefined);
        if (!gameRoot) return;
        if (get().mode === "web") await get().exportWeb();
        else await get().runNative();
      },
      exportWeb: async () => {
        const { gameRoot, status } = get();
        if (!gameRoot) return;
        if (status === "exporting") { dirty = true; return; }
        set({ status: "exporting", message: undefined });
        try {
          const bin = await ensureGodot();
          const rel = await invoke<string>("godot_export_web", { godot: bin, root: gameRoot });
          if (get().gameRoot !== gameRoot) return;
          set((s) => ({ status: "running", webUrl: webBase(isWindows) + rel, reloadToken: s.reloadToken + 1 }));
        } catch (e) {
          const msg = String(e);
          set((s) => ({ status: "error", message: msg, log: [...s.log, ...msg.split("\n")].slice(-500) }));
        }
        if (dirty) { dirty = false; void get().exportWeb(); }
      },
      reload: async () => (get().mode === "web" ? get().exportWeb() : get().runNative()),
      runNative: async () => {
        const { gameRoot } = get();
        if (!gameRoot || !isTauri) return;
        const run = ++nativeRun;
        const stale = () => run !== nativeRun || get().gameRoot !== gameRoot || !isNativeMode(get().mode);
        set({ status: "exporting", message: undefined, ptyId: undefined });
        try {
          if (!(await invoke<boolean>("godot_bridge_installed", { root: gameRoot }))) {
            const ok = await confirmDialog({
              title: "Instalar puente de Lemon Engine",
              message: "Se añadirá addons/lemon_bridge al proyecto (necesario para acoplar la ventana). ¿Continuar?",
              okLabel: "Continuar",
              danger: false,
            });
            if (!ok) { set({ mode: "web" }); void get().exportWeb(); return; }
            await invoke("godot_install_bridge", { root: gameRoot });
          }
          if (stale()) return;
          const bin = await ensureGodot();
          if (stale()) return;
          const ch = new Channel<NativeEvent>();
          ch.onmessage = (e) => {
            if (run !== nativeRun) return;
            if (e.event === "output") pushLog(e.data.split(/\r?\n/).filter(Boolean));
            else {
              pushLog([`# El juego terminó (código ${e.data.code ?? "?"})`]);
              set({ status: "idle", ptyId: undefined });
            }
          };
          const b = lastBounds ?? { x: 0, y: 0, width: 640, height: 480, visible: false, top: true };
          const started = await invoke<{ id: number }>("godot_run_native", { godot: bin, root: gameRoot, bounds: b, integrated: get().mode === "integrated", onEvent: ch });
          if (stale()) { void invoke("godot_stop"); return; }
          set({ status: "running", ptyId: started.id });
        } catch (e) {
          if (run !== nativeRun) return;
          const msg = String(e);
          set((s) => ({ status: "error", message: msg, log: [...s.log, ...msg.split("\n")].slice(-500) }));
        }
      },
      stop: () => {
        stopNative();
        set({ status: "idle", webUrl: undefined, message: undefined });
      },
    }),
    { ...persistOptions, name: "lemon.godot", partialize: (s) => ({ mode: s.mode, webFile: s.webFile }) },
  ),
);

function stopNative() {
  nativeRun++;
  clearTimeout(restartTimer);
  if (isTauri) void invoke("godot_stop").catch(() => undefined);
}

async function ensureListener() {
  if (listening) return;
  listening = true;
  await listen<{ root: string; paths: string[] }>("project-changed", ({ payload }) => {
    const s = useGodot.getState();
    const studio = useSettings.getState().studioPath;
    if (payload.root === s.gameRoot) {
      if (s.mode === "web" && s.status !== "idle") void s.exportWeb();
      if (isNativeMode(s.mode) && s.status !== "idle" && restartsNative(payload.paths)) {
        clearTimeout(restartTimer);
        restartTimer = setTimeout(() => void useGodot.getState().runNative(), 400);
      }
      if (reloadsGame(payload.paths)) useGodot.setState((x) => ({ webReloadToken: x.webReloadToken + 1 }));
    } else if (studio && payload.root === studio) {
      useGodot.setState((x) => ({ studioChanged: x.studioChanged + 1 }));
    }
  });
}
