import { fs } from "../../services/workspace";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { persistOptions } from "../../stores/persist";
import { useSettings } from "../../stores/settingsStore";
import { isTauri, isWindows } from "../../lib/platform";
import { ensureGodot } from "../installer/installer";
import { onProjectChange } from "../../services/projectChanges";
import { invalidateImages } from "../studio/assets";
import { useStudio } from "../studio/studio";
import { reloadsGame, liveChange, needsProcessRestart, patchEncoding, restartsEngine, viewportReady, webBase } from "./urls";

export interface NativeBounds { x: number; y: number; width: number; height: number; visible: boolean; top: boolean }
type NativeEvent = { event: "output"; data: string } | { event: "exit"; data: { code: number | null } };

export type GodotMode = "web" | "native" | "integrated";
export const isNativeMode = (m: GodotMode) => m !== "web";

export interface GodotState {
  mode: GodotMode;
  /** When on, file changes patch the running game and Play does not restart Godot. */
  hotReload: boolean;
  /** Game runs in its own OS window (another screen). The center is free for chat or panels. */
  detached: boolean;
  status: "idle" | "exporting" | "running" | "error";
  message?: string;
  pendingChange?: string;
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
  setHotReload: (on: boolean) => void;
  setDetached: (on: boolean) => void;
  setWebFile: (root: string, rel: string) => void;
  open: (gameRoot: string | null) => Promise<void>;
  exportWeb: () => Promise<void>;
  reload: (force?: boolean) => Promise<void>;
  runNative: () => Promise<void>;
  stop: () => void;
}

let dirty = false;
let webRun = 0;
let lastBounds: NativeBounds | null = null;
let nativeRun = 0;
/** Project waiting to launch until the viewport is actually on screen. */
let pendingNative: string | null = null;

/** Called by the panel on every bounds sync; used for (re)starts. */
export const rememberBounds = (b: NativeBounds) => {
  lastBounds = b;
  if (!pendingNative || !viewportReady(b) || pendingNative !== useGodot.getState().gameRoot) return;
  pendingNative = null;
  void useGodot.getState().runNative();
};

let logTimer: number | undefined;
let buffered: string[] = [];
function flushLog() {
  window.clearTimeout(logTimer);
  logTimer = undefined;
  const lines = buffered;
  buffered = [];
  if (lines.length) useGodot.setState((s) => ({ log: [...s.log, ...lines].slice(-500) }));
}
function pushLog(lines: string[]) {
  buffered.push(...lines.slice(-500));
  if (buffered.length > 1000) buffered = buffered.slice(-500);
  logTimer ??= window.setTimeout(flushLog, 300);
}
let listening = false;

export const useGodot = create<GodotState>()(
  persist(
    (set, get) => ({
      mode: "integrated", // Play defaults to the native (embedded) runtime on every platform
      hotReload: false,
      detached: false,
      status: "idle",
      reloadToken: 0,
      webReloadToken: 0,
      studioChanged: 0,
      webFile: {},
      gameRoot: null,
      log: [],
      setMode: (requested) => {
        const mode = requested === "native" ? "integrated" : requested;
        if (get().mode === mode) return;
        webRun++;
        dirty = false;
        set({ mode, status: "idle", pendingChange: undefined, webUrl: undefined, message: undefined });
        const { gameRoot } = get();
        if (mode === "web") {
          stopNative();
          if (gameRoot) void get().exportWeb();
        } else {
          stopNative();
          set({ status: "idle", pendingChange: undefined, webUrl: undefined, message: undefined });
          if (gameRoot) void get().runNative();
        }
      },
      setHotReload: (hotReload) => {
        const pending = get().pendingChange;
        const root = get().gameRoot;
        set(hotReload ? { hotReload, pendingChange: undefined } : { hotReload });
        if (!hotReload || !pending || !root) return;
        const file = root.replace(/[\\/]+$/, "") + "/" + pending.replace(/^res:\/\//, "");
        const change = liveChange(root, file);
        if (change) void applyLive(root, change);
      },
      setDetached: (detached) => {
        set({ detached });
        const s = get();
        if (!s.gameRoot) return;
        if (s.mode === "web") {
          if (!detached) void invoke("game_window_close").catch(() => undefined);
          else if (s.webUrl) void invoke("game_window_open", { url: s.webUrl }).catch(() => undefined);
          return;
        }
        if (s.status === "running" || s.status === "exporting") void get().reload(true);
      },
      setWebFile: (root, rel) => set((s) => ({ webFile: { ...s.webFile, [root]: rel } })),
      open: async (gameRoot) => {
        webRun++;
        dirty = false;
        stopNative();
        if (isTauri) void invoke("game_window_close").catch(() => undefined);
        set({ gameRoot, status: "idle", message: undefined, webUrl: undefined });
        if (!isTauri || !gameRoot) return;
        void ensureListener();
        const studio = useSettings.getState().studioPath;
        await invoke("watch_start", { roots: [gameRoot, studio].filter(Boolean) }).catch(() => undefined);
      },
      exportWeb: async () => {
        const { gameRoot, status, mode } = get();
        if (!gameRoot || mode !== "web") return;
        if (status === "exporting") { dirty = true; return; }
        const run = ++webRun;
        set({ status: "exporting", pendingChange: undefined, message: "Preparando Godot y las plantillas de exportación…" });
        try {
          const bin = await ensureGodot();
          if (run !== webRun) return;
          set({ message: "Importando recursos y exportando el juego…" });
          const rel = await invoke<string>("godot_export_web", { godot: bin, root: gameRoot });
          if (run !== webRun) return;
          set((s) => ({ status: "running", message: undefined, webUrl: webBase(isWindows) + rel, reloadToken: s.reloadToken + 1 }));
        } catch (e) {
          if (run !== webRun) return;
          const msg = String(e);
          set((s) => ({ status: "error", message: msg, log: [...s.log, ...msg.split("\n")].slice(-500) }));
        }
        if (dirty) { dirty = false; void get().exportWeb(); }
      },
      reload: async (force = false) => {
        const s = get();
        if (!restartsEngine(s.hotReload, s.status === "running", force)) return;
        return s.mode === "web" ? get().exportWeb() : get().runNative();
      },
      runNative: async () => {
        const { gameRoot } = get();
        if (!gameRoot || !isTauri) return;
        const detached = get().detached;
        // A launch before the panel is laid out uses a hidden 0×0 window and stays black.
        // A detached window does not need the panel: it is a normal OS window.
        if (!detached && !viewportReady(lastBounds)) {
          pendingNative = gameRoot;
          if (get().status === "idle" || get().status === "error") set({ status: "exporting", message: "Iniciando Godot…" });
          return;
        }
        pendingNative = null;
        const run = ++nativeRun;
        const stale = () => run !== nativeRun || get().gameRoot !== gameRoot || !isNativeMode(get().mode);
        set({ status: "exporting", pendingChange: undefined, message: undefined, ptyId: undefined });
        try {
          const bin = await ensureGodot();
          if (stale()) return;
          if (!get().detached && !viewportReady(lastBounds)) {
            pendingNative = gameRoot;
            return;
          }
          const ch = new Channel<NativeEvent>();
          let exited = false;
          ch.onmessage = (e) => {
            if (run !== nativeRun) return;
            if (e.event === "output") {
              pushLog(e.data.split(/\r?\n/).filter(Boolean));
              if (e.data.includes("[LemonPending]")) noteLiveResult(false, e.data.split("[LemonPending]")[1]);
              else if (e.data.includes("[LemonLive]")) noteLiveResult(true);
              if (/Failed to load script|Failed loading scene/.test(e.data) && !e.data.includes("[LemonPending]")) {
                flushLog();
                // Godot keeps running. Marking the session as error hid the picture on both
                // Mac and Windows whenever one script failed to compile.
                set({ message: get().log.slice(-12).join("\n") });
              }
            }
            else {
              exited = true;
              pushLog([`# El juego terminó (código ${e.data.code ?? "?"})`]);
              flushLog();
              const failed = e.data.code !== 0;
              set({ status: failed ? "error" : "idle", ptyId: undefined, message: failed ? get().log.slice(-15).join("\n") : undefined });
            }
          };
          const b = get().detached
            ? { x: 120, y: 80, width: 1280, height: 720, visible: true, top: false }
            : (lastBounds ?? { x: 0, y: 0, width: 640, height: 480, visible: true, top: true });
          const started = await invoke<{ id: number }>("godot_run_native", { godot: bin, root: gameRoot, bounds: b, integrated: !get().detached && get().mode === "integrated", onEvent: ch });
          if (stale()) return;
          if (!exited && get().status !== "error") set({ status: "running", ptyId: started.id });
        } catch (e) {
          if (run !== nativeRun) return;
          const msg = String(e);
          set((s) => ({ status: "error", message: msg, log: [...s.log, ...msg.split("\n")].slice(-500) }));
        }
      },
      stop: () => {
        webRun++;
        dirty = false;
        stopNative();
        if (isTauri) void invoke("game_window_close").catch(() => undefined);
        set({ status: "idle", pendingChange: undefined, webUrl: undefined, message: undefined });
      },
    }),
    {
      ...persistOptions,
      name: "lemon.godot",
      version: 2,
      migrate: (saved) => ({ ...(saved as object), hotReload: false }),
      // `mode` is intentionally NOT persisted: Play always starts on Native each launch.
      partialize: (s) => ({ webFile: s.webFile, hotReload: s.hotReload, detached: s.detached }),
    },
  ),
);

function stopNative() {
  pendingNative = null;
  nativeRun++;
  if (isTauri) void invoke("godot_stop").catch(() => undefined);
}

async function ensureListener() {
  if (listening) return;
  listening = true;
  let pending: ReturnType<typeof setTimeout> | undefined;
  let pendingRoot = "";
  const changed = new Set<string>();
  const schedule = (root: string, paths: string[] = []) => {
    if (useGodot.getState().gameRoot !== root) return;
    if (pendingRoot !== root) changed.clear();
    pendingRoot = root;
    for (const path of paths) changed.add(path);
    clearTimeout(pending);
    pending = setTimeout(() => {
      const files = [...changed];
      changed.clear();
      if (useGodot.getState().gameRoot !== root) return;
      invalidateImages();
      useStudio.getState().bump();
      for (const file of files) {
        const change = liveChange(root, file);
        if (change) void applyLive(root, change);
      }
    }, 250);
  };
  onProjectChange((root) => schedule(root));
  await listen<{ root: string; paths: string[] }>("project-changed", ({ payload }) => {
    const s = useGodot.getState();
    const studio = useSettings.getState().studioPath;
    if (payload.root === s.gameRoot) {
      schedule(payload.root, payload.paths);
      if (reloadsGame(payload.paths)) useGodot.setState((x) => ({ webReloadToken: x.webReloadToken + 1 }));
    } else if (studio && payload.root === studio) {
      useGodot.setState((x) => ({ studioChanged: x.studioChanged + 1 }));
    }
  });
}

type Patch = { type: "lemon-patch"; path: string; source: string };
let webFrame: Window | null = null;
export const gameFrame = () => webFrame;
const waiting = new Map<string, Patch>();
export function setGameFrame(frame: Window | null) {
  webFrame = frame;
  if (frame) {
    for (const patch of waiting.values()) frame.postMessage(patch, "*");
    waiting.clear();
  }
}

function deliverDetached(patch: Patch) {
  const script = `window.postMessage(${JSON.stringify(patch)}, "*")`;
  return invoke("game_window_eval", { script });
}

/** Re-send patches that arrived before the detached webview had finished loading. */
export function flushDetachedPatches(clear: boolean) {
  for (const patch of [...waiting.values()]) {
    void deliverDetached(patch).then(() => { if (clear) waiting.delete(patch.path); }).catch(() => undefined);
  }
}

const revisions = new Map<string, number>();
async function applyLive(root: string, change: NonNullable<ReturnType<typeof liveChange>>) {
  const state = useGodot.getState();
  if (state.status !== "running" && state.status !== "exporting") return;
  const { path } = change;
  const run = state.mode === "web" ? webRun : nativeRun;
  const revision = (revisions.get(path) ?? 0) + 1;
  revisions.set(path, revision);
  const current = () => {
    const next = useGodot.getState();
    return next.gameRoot === root && next.mode === state.mode && revisions.get(path) === revision &&
      run === (state.mode === "web" ? webRun : nativeRun);
  };
  try {
    // Hot reload patches the running process. The amber label is only for a manual restart.
    if (!state.hotReload) {
      useGodot.setState({ pendingChange: path });
      return;
    }
    if (needsProcessRestart(path)) {
      useGodot.setState({ pendingChange: undefined });
      return;
    }
    const roots = { game: root, studio: null };
    const source = patchEncoding(path) === "base64" ? await fs.readBase64(roots, path) : (await fs.read(roots, path)).text;
    if (!current()) return;
    const patch: Patch = { type: "lemon-patch", path: "res://" + path, source };
    if (state.mode === "web") {
      if (state.detached) {
        waiting.set(path, patch);
        void deliverDetached(patch).catch(() => undefined);
        window.setTimeout(() => flushDetachedPatches(false), 700);
        window.setTimeout(() => flushDetachedPatches(true), 2000);
      } else if (webFrame) webFrame.postMessage(patch, "*");
      else waiting.set(path, patch);
    } else {
      const id = useGodot.getState().ptyId;
      if (id === undefined) { waiting.set(path, patch); return; }
      await invoke("godot_patch", { id, patch: JSON.stringify(patch) });
    }
  } catch (error) {
    if (current()) {
      pushLog(["No se pudo actualizar " + path + ": " + String(error)]);
      noteLiveResult(false, path);
    }
  }
}

/** Bridge result. With hot reload on, a miss does not ask the user to restart the engine. */
export function noteLiveResult(ok: boolean, raw?: string) {
  const rel = raw?.trim().split(/\r?\n/, 1)[0]?.trim().replace(/^res:\/\//, "");
  const hot = useGodot.getState().hotReload;
  if (ok || hot) {
    if (!ok && hot && rel) pushLog(["Hot reload no pudo aplicar " + rel]);
    useGodot.setState({ pendingChange: undefined });
    return;
  }
  if (rel) useGodot.setState({ pendingChange: rel });
}

useGodot.subscribe((state, prev) => {
  if (state.gameRoot !== prev.gameRoot || state.mode !== prev.mode || state.status === "idle" || state.status === "error" ||
      (state.status === "exporting" && prev.status !== "exporting")) {
    waiting.clear();
    revisions.clear();
    webFrame = null;
  }
  if (state.mode !== "web" && state.status === "running" && state.ptyId !== undefined && prev.status !== "running") {
    for (const patch of waiting.values()) {
      void invoke("godot_patch", { id: state.ptyId, patch: JSON.stringify(patch) }).catch(() => noteLiveResult(false, patch.path));
    }
    waiting.clear();
  }
});
