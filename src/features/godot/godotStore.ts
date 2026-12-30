import { fs } from "../../services/workspace";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { persistOptions } from "../../stores/persist";
import { useSettings } from "../../stores/settingsStore";
import { isTauri, isWindows } from "../../lib/platform";
import { ensureGodot, forgetGodot } from "../installer/installer";
import { onProjectChange } from "../../services/projectChanges";
import { invalidateImages } from "../studio/assets";
import { useStudio } from "../studio/studio";
import { reloadsGame, liveChange, patchEncoding, restartsEngine, viewportReady, webBase } from "./urls";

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
  /** Hot reload restart in progress: the last frame stays on screen (game window hidden) until
   *  the restarted game reports it is back where it was. */
  /** Game window hidden while Godot restarts (`frame`: last picture shown meanwhile) or boots (`boot`). */
  restoring?: { frame?: string; boot?: boolean };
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
  /** Script (project-relative .gd) running in the Tests tab instead of the game; null = the game. */
  testScript: string | null;
  /** The running Godot is the test's own (not the game it replaced): only then the Tests tab shows it. */
  testLive: boolean;
  log: string[];
  setMode: (m: GodotMode) => void;
  setHotReload: (on: boolean) => void;
  setDetached: (on: boolean) => void;
  setWebFile: (root: string, rel: string) => void;
  open: (gameRoot: string | null) => Promise<void>;
  exportWeb: () => Promise<void>;
  reload: (force?: boolean) => Promise<void>;
  runNative: (isRetry?: boolean) => Promise<void>;
  /** Runs a script (extends SceneTree) embedded in the Tests tab, in place of the game. */
  runScript: (rel: string) => Promise<void>;
  stop: () => void;
  /** The native watchdog killed the game because the view stopped repainting. Show a retry error and
   *  cancel the in-flight run so its auto-retry does not relaunch straight back into the freeze. */
  recoverFromFreeze: () => void;
}

let dirty = false;
/** True right after a freeze recovery, so the dying game's exit does not trigger an auto-retry loop. */
let frozeRecover = false;
let webRun = 0;
let lastBounds: NativeBounds | null = null;
let nativeRun = 0;
/** Auto-retries used for the current launch. On macOS Godot aborts in `_RegisterApplication`
 *  (NSApplication init) when the studio was itself launched from a non-Aqua session (terminal,
 *  agent) and loses the race to register with LaunchServices. It is transient — relaunching works.
 *  We silently retry one early crash before surfacing an error. */
let nativeRetries = 0;
/** Project waiting to launch until the viewport is actually on screen. */
let pendingNative: string | null = null;

/** Where the native game is drawn right now (CSS px), or null. */
export const gameBounds = () => lastBounds;

/** Ready to launch into the panel. A test starts with the panel's size alone: the Tests tab keeps
 *  Godot hidden until the test's own window is up, so waiting for "visible" there never ended. */
const launchReady = (b: NativeBounds | null) =>
  viewportReady(b) || (!!startScript && !!b && b.width >= 8 && b.height >= 8);

/** A start waits for the panel to be laid out: the panel then checks its size often, not every second. */
export const startPending = () => pendingNative !== null;

/** Called by the panel on every bounds sync; used for (re)starts. */
export const rememberBounds = (b: NativeBounds) => {
  lastBounds = b;
  if (!pendingNative || !launchReady(b) || pendingNative !== useGodot.getState().gameRoot) return;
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
      testScript: null,
      testLive: false,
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
        // Turning hot reload on with a change waiting: restart now to show it.
        const s = get();
        if (s.status === "running" || s.status === "exporting") void s.reload(true);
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
      runScript: async (rel) => {
        const { gameRoot } = get();
        if (!gameRoot || !isTauri) return;
        startScript = `res://${rel.replace(/\\/g, "/").replace(/^\/+/, "")}`;
        // Embedded native runtime, in the panel (not the web export, not a separate window).
        set({ testScript: rel, testLive: false, mode: isNativeMode(get().mode) ? get().mode : "integrated", detached: false });
        pushLog([`# Ejecutando ${rel}`]);
        await get().runNative();
      },
      reload: async (force = false) => {
        const s = get();
        // A test is on screen: file changes must not swap it for the game.
        if (s.testScript && !force) return;
        if (!restartsEngine(s.hotReload, s.status === "running", force)) return;
        return s.mode === "web" ? get().exportWeb() : get().runNative();
      },
      runNative: async (isRetry = false) => {
        const { gameRoot } = get();
        if (!gameRoot || !isTauri) return;
        if (!isRetry) nativeRetries = 0;
        const detached = get().detached;
        // A launch before the panel is laid out uses a hidden 0×0 window and stays black.
        // A detached window does not need the panel: it is a normal OS window.
        // A hot reload restart launches into a hidden panel (the last frame covers it): only its size matters.
        const sized = !!lastBounds && lastBounds.width >= 8 && lastBounds.height >= 8;
        if (!detached && !launchReady(lastBounds) && !(get().restoring && sized)) {
          pendingNative = gameRoot;
          if (get().status === "idle" || get().status === "error") set({ status: "exporting", message: "Iniciando Godot…" });
          return;
        }
        pendingNative = null;
        const run = ++nativeRun;
        const stale = () => run !== nativeRun || get().gameRoot !== gameRoot || !isNativeMode(get().mode);
        // Play (no script queued) goes back to the game.
        const script = startScript;
        startScript = null;
        if (!script && get().testScript) set({ testScript: null, testLive: false });
        set({ status: "exporting", pendingChange: undefined, message: undefined, ptyId: undefined });
        const launchedAt = Date.now();
        try {
          const bin = await ensureGodot();
          if (stale()) return;
          if (!get().detached && !viewportReady(lastBounds) && !(script && lastBounds && lastBounds.width >= 8 && lastBounds.height >= 8)) {
            pendingNative = gameRoot;
            startScript = script; // keep it for the deferred start
            return;
          }
          const ch = new Channel<NativeEvent>();
          let exited = false;
          ch.onmessage = (e) => {
            if (run !== nativeRun) return;
            if (e.event === "output") {
              pushLog(e.data.split(/\r?\n/).filter(Boolean));
              if (e.data.includes("[LemonPending]")) noteLiveResult(false, e.data.split("[LemonPending]")[1]);
              else if (e.data.includes("[LemonSetup]")) noteSetupPending(e.data.split("[LemonSetup]")[1]);
              else if (e.data.includes("[LemonLive]")) noteLiveResult(true);
              if (e.data.includes("[LemonRestored]")) endRestoring();
              if (e.data.includes("[LemonReady]") && get().restoring?.boot) endRestoring();
              if (/Failed to load script|Failed loading scene/.test(e.data) && !e.data.includes("[LemonPending]")) {
                flushLog();
                // Godot keeps running. Marking the session as error hid the picture on both
                // Mac and Windows whenever one script failed to compile.
                set({ message: get().log.slice(-12).join("\n") });
              }
            }
            else {
              exited = true;
              endRestoring();
              const failed = e.data.code !== 0;
              // Transient launch crash (the macOS `_RegisterApplication` abort in NSApplication init,
              // Abort trap 6): the game died in the first seconds, before it could draw. It is a
              // LaunchServices registration race and relaunching works — it just sometimes needs a few
              // tries, especially on restart (the previous instance's registration is still tearing
              // down). Retry several times with growing backoff to let LaunchServices settle before
              // surfacing an error. A real project error does not crash AppKit init, so an early abort
              // is specifically this, not a user bug we would hide.
              if (failed && !script && !frozeRecover && !stale() && nativeRetries < 5 && Date.now() - launchedAt < 4000) {
                nativeRetries += 1;
                const backoff = Math.min(300 + nativeRetries * 350, 1800);
                pushLog([`# El juego se cerró al arrancar (código ${e.data.code ?? "?"}); reintento ${nativeRetries}/5…`]);
                flushLog();
                set({ status: "exporting", ptyId: undefined, message: "Reintentando iniciar el juego…" });
                setTimeout(() => { if (!stale()) void get().runNative(true); }, backoff);
                return;
              }
              nativeRetries = 0;
              pushLog([script ? `# El script terminó (código ${e.data.code ?? "?"})` : `# El juego terminó (código ${e.data.code ?? "?"})`]);
              flushLog();
              set({ status: failed ? "error" : "idle", ptyId: undefined, message: failed ? get().log.slice(-15).join("\n") : undefined });
            }
          };
          const b = get().detached
            ? { x: 120, y: 80, width: 1280, height: 720, visible: true, top: false }
            : (lastBounds ?? { x: 0, y: 0, width: 640, height: 480, visible: true, top: true });
          const scene = startScene;
          startScene = null;
          // Play: keep the window hidden (black panel) while Godot boots, so its empty boot screen
          // never shows, and launch it in the background (it does not take the focus).
          if (!get().restoring && !script && !get().detached) {
            set({ restoring: { boot: true } });
            clearTimeout(restoringTimer);
            restoringTimer = setTimeout(endRestoring, 12000);
          }
          const started = await invoke<{ id: number }>("godot_run_native", { godot: bin, root: gameRoot, bounds: b, integrated: !get().detached && get().mode === "integrated", scene, hidden: !!get().restoring, script, onEvent: ch });
          if (stale()) return;
          if (!exited && get().status !== "error") set({ status: "running", ptyId: started.id, testLive: !!script });
        } catch (e) {
          if (run !== nativeRun) return;
          forgetGodot(); // the remembered Godot may be gone: look it up again next time
          endRestoring();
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
      recoverFromFreeze: () => {
        frozeRecover = true;
        // stopNative() bumps the run counter, so the just-killed game's exit event (and its auto-retry)
        // is ignored — otherwise it would relaunch straight back into the freeze.
        stopNative();
        set({ status: "error", pendingChange: undefined, webUrl: undefined, ptyId: undefined, message: "La vista del juego se bloqueó y Lemon Studio la detuvo para no congelarse. Pulsa Jugar para reintentar." });
        setTimeout(() => { frozeRecover = false; }, 2000);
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

let restartTimer: ReturnType<typeof setTimeout> | undefined;
/** Scene the next native start opens straight into (hot reload restart), then cleared. */
let startScene: string | null = null;
/** Script the next native start runs (Tests tab), then cleared. */
let startScript: string | null = null;
let restoringTimer: ReturnType<typeof setTimeout> | undefined;
function endRestoring() {
  clearTimeout(restoringTimer);
  if (useGodot.getState().restoring) useGodot.setState({ restoring: undefined });
}
/** Restart with the latest files once changes stop for a moment, never in the middle of an
 * assistant turn on this project: a burst of edits becomes a single restart. */
function scheduleRestart(root: string) {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(async () => {
    const s = useGodot.getState();
    if (!s.hotReload || s.gameRoot !== root || (s.status !== "running" && s.status !== "exporting")) return;
    // Lazy import: the chat store must not load together with the Godot store.
    const { useChats } = await import("../chat/chatStore");
    if (Object.values(useChats.getState().threads).some((t) => t.busy && t.projectId === root)) { scheduleRestart(root); return; }
    if (useGodot.getState().gameRoot !== root || !useGodot.getState().hotReload) return;
    // Keep the current picture on screen while Godot restarts (no loading screen, no black).
    const frame = await invoke<string>("godot_frame", { width: 1280 }).catch(() => undefined);
    useGodot.setState({ restoring: { frame } });
    clearTimeout(restoringTimer);
    restoringTimer = setTimeout(endRestoring, 12000); // never stay frozen if something goes wrong
    // Snapshot: the restarted game opens straight into this scene, exactly as it was.
    startScene = await invoke<string | null>("godot_save_state").catch(() => null);
    if (useGodot.getState().gameRoot !== root || !useGodot.getState().hotReload) { endRestoring(); return; }
    void useGodot.getState().reload(true);
  }, 250);
}

const revisions = new Map<string, number>();
/** Last content sent per file: an identical change (a rewrite with the same bytes) is not sent again. */
const lastSent = new Map<string, string>();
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
    // Without hot reload the change waits for a manual restart (amber "Reinicio pendiente").
    if (!state.hotReload) {
      useGodot.setState({ pendingChange: path });
      return;
    }
    const roots = { game: root, studio: null };
    const source = patchEncoding(path) === "base64" ? await fs.readBase64(roots, path) : (await fs.read(roots, path)).text;
    if (!current()) return;
    // Same bytes as before: the file was rewritten but nothing changed.
    if (lastSent.get(path) === source) return;
    lastSent.set(path, source);
    // With hot reload every change restarts the game on its own (the user's choice), once the
    // edits settle and the assistant has finished its turn.
    if (state.mode !== "web") {
      scheduleRestart(root);
      return;
    }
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

/** Hot reload applied the change, but part of it (setup code, a node type) only shows after a restart. */
export function noteSetupPending(raw?: string) {
  const rel = raw?.trim().split(/\r?\n/, 1)[0]?.trim().replace(/^res:\/\//, "");
  if (!rel) return;
  // Quiet note only: with hot reload nothing asks for a restart.
  pushLog([rel + ": aplicado en caliente; lo que se construye al iniciar (_ready) se actualiza al reiniciar"]);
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
    lastSent.clear();
    webFrame = null;
  }
  if (state.mode !== "web" && state.status === "running" && state.ptyId !== undefined && prev.status !== "running") {
    for (const patch of waiting.values()) {
      void invoke("godot_patch", { id: state.ptyId, patch: JSON.stringify(patch) }).catch(() => noteLiveResult(false, patch.path));
    }
    waiting.clear();
  }
});
