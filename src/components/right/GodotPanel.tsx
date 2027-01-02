import { useShallow } from "zustand/react/shallow";
import { screenshot, startRecording } from "../../features/godot/capture";
import { Camera, Loader2, Video, Maximize2, Minimize2, Pause, Play, RotateCw, Square, StepForward } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { flushDetachedPatches, noteLiveResult, noteSetupPending, rememberBounds, setGameFrame, startPending, useGodot } from "../../features/godot/godotStore";
import { RESOLUTIONS, command, fitRect, type Size } from "../../features/godot/viewport";
import { fs } from "../../services/workspace";
import { toast } from "../../stores/toastStore";
import { useSettings } from "../../stores/settingsStore";
import { Select } from "../ui/Select";
import { nativeVisible, showsRestartPending } from "../../features/godot/urls";
import { useUi } from "../../stores/uiStore";
import { godotButton, godotKey } from "../../features/godot/inputForward";
import { isMac, isTauri, isWindows } from "../../lib/platform";
import { cn } from "../../lib/cn";

const STATUS = { idle: "Off", exporting: "Cargando", running: "Live", error: "Error" } as const;

/** Game resolution declared in project.godot (Godot's default when absent). */
function useProjectSize(root: string | null): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  useEffect(() => {
    if (!root) return;
    void fs.read({ game: root, studio: null }, "project.godot").then(({ text }) => {
      const n = (k: string) => Number(new RegExp(`^window/size/${k}=(\\d+)`, "m").exec(text)?.[1] ?? 0);
      setSize({ w: n("viewport_width") || 1152, h: n("viewport_height") || 648 });
    }, () => setSize({ w: 1152, h: 648 }));
  }, [root]);
  return size;
}

function useBoxSize(ref: React.RefObject<HTMLDivElement | null>): Size {
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      if (document.documentElement.classList.contains("is-resizing")) return;
      const w = el.clientWidth;
      const h = el.clientHeight;
      setBox((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    const schedule = () => {
      if (document.documentElement.classList.contains("is-resizing") || raf) return;
      raf = requestAnimationFrame(measure);
    };
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    window.addEventListener("lemon-split-end", schedule);
    schedule();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("lemon-split-end", schedule);
    };
  }, [ref]);
  return box;
}

const tbtn = "grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent";

/** The Tests tab shows Godot only while a test runs there (never the game behind it). */
const testOnScreen = () => {
  const g = useGodot.getState();
  return !!g.testScript && g.testLive && g.status === "running";
};

export function GodotPanel({ root }: { root: string | null }) {
  const g = useGodot(useShallow(({ log: _log, ...state }) => state));
  const { gameRes, gameScale, viewportMax, set } = useUi();
  const [paused, setPaused] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const game = useRef<HTMLDivElement>(null);
  const boxSize = useBoxSize(box);
  const projectSize = useProjectSize(root);
  const preset = RESOLUTIONS.find((r) => r.id === gameRes) ?? RESOLUTIONS[0]!;
  // Web and native both honour the chosen resolution and scale ("Ajustar" fits it inside the
  // panel keeping its aspect). Filling the whole panel in native made the game look zoomed/cropped.
  const rect = fitRect(boxSize, preset.id === "project" ? projectSize : preset, gameScale);
  const native = g.mode !== "web";
  useEffect(() => { if (g.mode === "native") g.setMode("integrated"); }, [g.mode]);
  const booted = useRef<string | null>(null);
  useEffect(() => {
    if (!root || g.gameRoot !== root) return;
    if (!g.detached && (boxSize.w < 8 || boxSize.h < 8)) return;
    if (booted.current === root) return;
    let cancel = false;
    const id = requestAnimationFrame(() => {
      if (cancel || booted.current === root) return;
      const s = useGodot.getState();
      if (s.gameRoot !== root) return;
      booted.current = root;
      const alreadyUp = s.status === "running" || s.status === "exporting";
      // Don't auto-start the game on launch unless the user opted in (Ajustes → Godot). A game that
      // is already up (started before the viewport existed) is just re-attached to the viewport.
      if (!alreadyUp && !useSettings.getState().autoLaunchGame) return;
      void s.reload(alreadyUp);
    });
    return () => { cancel = true; cancelAnimationFrame(id); };
  }, [root, g.gameRoot, g.detached, boxSize.w, boxSize.h]);
  const live = native && g.status === "running" && !g.detached;
  const [readyToken, setReadyToken] = useState<number>();
  const canCapture = live || (!native && g.status === "running" && readyToken === g.reloadToken);
  useNativeBounds(game, !!root && native && !g.detached);
  useEffect(() => {
    if (!isTauri) return;
    if (g.mode === "web" && g.detached && g.webUrl) {
      let cancel = false;
      const timers: number[] = [];
      void invoke("game_window_open", { url: g.webUrl }).then(() => {
        if (cancel) return;
        flushDetachedPatches(false);
        timers.push(window.setTimeout(() => flushDetachedPatches(false), 1500));
        timers.push(window.setTimeout(() => flushDetachedPatches(true), 3000));
      }, (e) => toast({ kind: "error", title: "No se pudo abrir la ventana del juego", detail: String(e) }));
      return () => { cancel = true; timers.forEach((t) => window.clearTimeout(t)); };
    }
    if (!g.detached || g.mode !== "web") void invoke("game_window_close").catch(() => undefined);
  }, [g.mode, g.detached, g.webUrl, g.reloadToken]);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (native) return;
    const receive = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || typeof e.data !== "string") return;
      if (e.data === "[LemonReady]") {
        setGameFrame(frame.current.contentWindow);
        setReadyToken(g.reloadToken);
      }
      if (e.data.startsWith("[LemonPending] ")) noteLiveResult(false, e.data.slice(15));
      else if (e.data.startsWith("[LemonSetup] ")) noteSetupPending(e.data.slice(13));
      else if (e.data.startsWith("[LemonLive]")) noteLiveResult(true);
    };
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
      setGameFrame(null);
    };
  }, [native, g.reloadToken]);
  useEffect(() => setPaused(false), [g.status]);
  useEffect(() => {
    if (!isMac || !isTauri) return;
    let stop = () => {};
    void listen("lemon-embed", () => {
      const s = useGodot.getState();
      if (s.status === "running" && s.mode !== "web" && !s.detached) s.setDetached(true);
    }).then((un) => { stop = un; });
    return () => stop();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // F11 or Cmd/Ctrl+Enter toggle the full game view.
      if (e.key === "F11" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) { e.preventDefault(); set({ viewportMax: !useUi.getState().viewportMax }); }
      else if (e.key === "Escape" && useUi.getState().viewportMax) { e.preventDefault(); set({ viewportMax: false }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [set]);

  if (!root) return <Empty text="Abre un proyecto de Godot para ver el juego en vivo." />;
  const send = (cmd: Parameters<typeof command>[0], args?: Record<string, unknown>) => void invoke("godot_command", { command: command(cmd, args) }).catch(() => undefined);
  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="no-scrollbar flex h-10 shrink-0 items-center gap-1.5 overflow-x-auto whitespace-nowrap border-b border-line-soft px-2 [&>*]:shrink-0">
        <Select ariaLabel="Resolución" className="w-48" value={gameRes} onChange={(v) => set({ gameRes: v })} options={RESOLUTIONS.map((r) => ({ value: r.id, label: r.id === "project" && projectSize ? `Proyecto (${projectSize.w} × ${projectSize.h})` : r.label }))} />
        <Select ariaLabel="Escala" className="w-24" value={String(gameScale)} onChange={(v) => set({ gameScale: v === "fit" ? "fit" : (Number(v) as 1 | 2) })} options={[{ value: "fit", label: "Ajustar" }, { value: "1", label: "100 %" }, { value: "2", label: "200 %" }]} />
        <div className="mx-1 h-4 w-px bg-line" />
        <button className={tbtn} title={paused ? "Reanudar" : "Pausar"} disabled={!live} onClick={() => { send("pause", { on: !paused }); setPaused(!paused); }}>{paused ? <Play size={14} /> : <Pause size={14} />}</button>
        <button className={tbtn} title="Avanzar un fotograma" disabled={!live || !paused} onClick={() => send("step")}><StepForward size={14} /></button>
        <button className={tbtn} title="Copiar captura al portapapeles" disabled={!canCapture} onClick={() => void screenshot()}><Camera size={14} /></button>
        <RecordButton live={canCapture} web={!native} />
        <div className="flex-1" />
        <span title={g.message ?? undefined} className={cn("flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium uppercase tracking-wider", g.status === "error" ? "bg-error/10 text-error" : g.status === "running" ? "bg-success/10 text-success" : "text-faint")}>
          <span className={cn("h-1.5 w-1.5 rounded-full bg-current", (g.status === "exporting" || g.status === "running") && "animate-pulse")} />
          {STATUS[g.status]}
        </span>
        {showsRestartPending(g.hotReload, g.pendingChange, g.status) && <span className="truncate text-xs text-warning" title={g.pendingChange}>Reinicio pendiente</span>}
        <button className={tbtn} title="Reiniciar Godot" onClick={() => void g.reload(true)} disabled={g.status === "exporting"}><RotateCw size={14} /></button>
        <button className={tbtn} title="Detener" onClick={g.stop} disabled={g.status === "idle"}><Square size={13} /></button>
        <button className={tbtn} title={viewportMax ? "Salir de pantalla completa (Esc)" : "Pantalla completa (⌘/Ctrl+Enter)"} onClick={() => set({ viewportMax: !viewportMax })}>{viewportMax ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
      </div>
      <div ref={box} className="relative min-h-0 flex-1 overflow-hidden bg-[#0b0b0c]">
        {g.status === "error" ? (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div className="max-w-sm rounded-lg border border-line bg-surface p-4 text-[12.5px] text-fg-2">
              <div className="mb-1 font-medium text-error">No se pudo iniciar el juego</div>
              <div className="max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11.5px] text-muted">{g.message}</div>
              <button onClick={() => useUi.getState().setSettingsOpen(true)} className="mt-3 text-accent hover:underline">Abrir Ajustes</button>
            </div>
          </div>
        ) : (
          <div ref={game} style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} className={cn("absolute", g.mode === "integrated" && isMac ? "bg-transparent" : "bg-black")}>
            {/* Hot reload restart: the game's last frame, until it is back where it was. */}
            {g.restoring && (
              <div className="pointer-events-none absolute inset-0 z-10">
                {g.restoring.frame && <img src={g.restoring.frame} alt="" className="size-full object-cover" />}
                <span className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 text-[11.5px] text-white/90 backdrop-blur">
                  <span className="size-1.5 animate-pulse rounded-full bg-accent" /> {g.restoring.boot ? "Iniciando el juego…" : "Aplicando cambios…"}
                </span>
              </div>
            )}
            {native ? (
              <div className="absolute inset-0 flex items-center justify-center text-[12.5px] text-faint">
                {g.status === "running" ? (isMac ? "Conectando la imagen del juego…" : "Iniciando viewport de Godot…") : g.status === "exporting" ? (g.message ?? "Iniciando Godot…") : "Juego detenido. Pulsa Jugar para iniciarlo."}
                {isMac && live && <InputCapture />}
              </div>
            ) : g.detached ? (
              <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-[12.5px] text-faint">El juego está en su propia ventana. Puedes moverla a otra pantalla.</div>
            ) : g.webUrl ? (
              <iframe ref={frame} key={g.reloadToken} src={g.webUrl} aria-label="Juego" allow="autoplay; fullscreen; gamepad" className="h-full w-full bg-black" />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-[12.5px] text-faint">{g.message ?? (g.status === "exporting" ? "Exportando…" : "Pulsa Jugar para exportar")}</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * macOS: the game window is unfocusable and lets clicks through (so Stage Manager never swaps
 * apps); this transparent layer over the viewport takes mouse and keyboard and forwards them.
 */
function InputCapture() {
  const ref = useRef<HTMLDivElement>(null);
  const send = (event: Record<string, unknown>) => void invoke("godot_input", { event }).catch(() => undefined);
  const pos = (e: React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const key = (e: React.KeyboardEvent, p: boolean) => {
    const k = godotKey(e.code);
    if (!k || (e.metaKey && p && e.code !== "MetaLeft" && e.code !== "MetaRight")) return; // keep ⌘ shortcuts for the app
    e.preventDefault();
    send({ t: "key", k, p, r: e.repeat, s: e.shiftKey, c: e.ctrlKey, a: e.altKey, u: e.key.length === 1 ? e.key : "" });
  };
  let last = 0;
  return (
    <div
      ref={ref}
      tabIndex={0}
      aria-label="Juego: haz clic para jugar"
      className="absolute inset-0 cursor-default outline-none"
      onMouseDown={(e) => { ref.current?.focus(); send({ t: "mb", b: godotButton(e.button), p: true, ...pos(e) }); }}
      onMouseUp={(e) => send({ t: "mb", b: godotButton(e.button), p: false, ...pos(e) })}
      onMouseMove={(e) => { const now = performance.now(); if (now - last > 12) { last = now; send({ t: "mm", ...pos(e) }); } }}
      onWheel={(e) => { const b = e.deltaY < 0 ? 4 : 5; send({ t: "mb", b, p: true, ...pos(e) }); send({ t: "mb", b, p: false, ...pos(e) }); }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => key(e, true)}
      onKeyUp={(e) => key(e, false)}
    />
  );
}

export function Empty({ text }: { text: string }) {
  return <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-[12.5px] text-faint">{text}</div>;
}

/** Keeps the native Godot window glued to the panel body (physical px conversion is done in Rust). */
let unmountHide = 0;
function useNativeBounds(ref: React.RefObject<HTMLDivElement | null>, enabled: boolean) {
  useEffect(() => {
    if (!enabled || !isTauri) return;
    window.clearTimeout(unmountHide);
    const win = getCurrentWindow();
    let raf = 0;
    let alive = true;
    // macOS: the game is a separate window; it follows Lemon Studio (hidden when another app is in front
    // or the editor is minimised). Windows embeds it as a child window, which follows the parent itself.
    let minimized = false;
    let last = "";
    // True while the window is being dragged (the native game can't keep up; hide it meanwhile).
    let dragging = false;
    let dragTimer = 0;
    const sync = () => {
      raf = 0;
      if (document.documentElement.classList.contains("is-resizing")) return;
      const el = ref.current;
      if (!el || !alive) return;
      const r = el.getBoundingClientRect();
      const { activeDoc, settingsOpen, overlays, overlayRects } = useUi.getState();
      // Only step aside when a blocking overlay is open or an anchored popover actually overlaps
      // the game — side/toolbar popovers no longer blank the whole viewport.
      const over = Object.values(overlayRects).filter((o) => o.x < r.right && o.x + o.w > r.left && o.y < r.bottom && o.y + o.h > r.top);
      // Windows cuts popovers out of the game window (the game stays visible around them);
      // elsewhere an overlapping popover still makes the game step aside.
      const covered = overlays > 0 || (!isWindows && over.length > 0);
      const holes = isWindows
        ? over.map((o) => ({ x: Math.max(0, o.x - r.x), y: Math.max(0, o.y - r.y), w: Math.min(r.right, o.x + o.w) - Math.max(r.left, o.x), h: Math.min(r.bottom, o.y + o.h) - Math.max(r.top, o.y) }))
        : [];
      const b = {
        x: r.x, y: r.y, width: r.width, height: r.height,
        // The webview's real CSS→physical ratio, so Windows places the game exactly on this rect.
        dpr: window.devicePixelRatio || 1,
        // Hidden while a hot reload restart restores the game: the last frame stays on screen.
        visible: !dragging && !minimized && !useGodot.getState().restoring && nativeVisible({ hidden: document.hidden, tab: activeDoc === "game" || (activeDoc === "tests" && testOnScreen()) ? "juego" : activeDoc, panelOpen: !settingsOpen && !covered, mode: "native" }) && r.width > 1 && r.height > 1,
        top: true,
        holes,
      };
      const key = `${Math.round(b.x)}:${Math.round(b.y)}:${Math.round(b.width)}:${Math.round(b.height)}:${b.visible}:${holes.map((o) => [o.x, o.y, o.w, o.h].map(Math.round).join(",")).join(";")}`;
      if (key === last) return;
      last = key;
      rememberBounds(b);
      const { mode, ptyId } = useGodot.getState();
      void invoke("godot_set_bounds", { bounds: b }).catch((error) => {
        const current = useGodot.getState();
        if (alive && ptyId !== undefined && current.ptyId === ptyId && current.mode === mode && current.status === "running") {
          // Windows keeps looking for the game window. Stopping here and jumping
          // to Web is what made Play feel like it randomly failed.
          if (isWindows) return;
          current.stop();
          useGodot.setState({ status: "error", message: String(error) });
        }
      });
    };
    const schedule = () => {
      if (!alive || document.documentElement.classList.contains("is-resizing") || raf) return;
      raf = requestAnimationFrame(sync);
    };
    const ro = new ResizeObserver(schedule);
    if (ref.current) ro.observe(ref.current);
    const un: Array<() => void> = [];
    const track = (p: Promise<() => void>) => void p.then((f) => (alive ? un.push(f) : f()));
    // The native game window (child on Windows, separate window on macOS) can't keep up with a fast
    // window drag and lags visibly behind. Hide the game while the window moves and re-place it
    // when the drag settles — on both platforms.
    const onMove = () => {
      const first = !dragging;
      dragging = true;
      window.clearTimeout(dragTimer);
      dragTimer = window.setTimeout(() => { dragging = false; last = ""; schedule(); }, 160);
      if (first) { last = ""; schedule(); } // hide immediately when the drag starts
    };
    track(win.onMoved(onMove));
    track(win.onResized(schedule));
    track(win.onScaleChanged(schedule));
    // Re-place even when the panel has not moved. On Mac the game layer falls off the
    // web view and the panel stays black; on Windows the popup has to follow the window.
    const tick = window.setInterval(() => {
      last = "";
      schedule();
      void win.isMinimized().then((m) => { if (m !== minimized) { minimized = m; schedule(); } });
    }, 1000);
    const unsub = useUi.subscribe(schedule);
    const unsubGame = useGodot.subscribe(schedule);
    // While (re)starting, place the new game window right away instead of on the 1 s tick, so
    // its boot frame never shows over the editor.
    const fast = window.setInterval(() => {
      const g = useGodot.getState();
      if (g.restoring || g.status === "exporting" || startPending()) { last = ""; schedule(); }
    }, 100);
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("lemon-split-end", schedule);
    schedule();
    return () => {
      alive = false;
      window.clearInterval(tick);
      window.clearTimeout(dragTimer);
      ro.disconnect();
      cancelAnimationFrame(raf);
      un.forEach((f) => f());
      unsub();
      unsubGame();
      window.clearInterval(fast);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("lemon-split-end", schedule);
      // Hide only if the panel stays gone. A dev replay of this effect would otherwise
      // hide the game after the next pass shows it, and the viewport stays black.
      unmountHide = window.setTimeout(() => {
        if (useGodot.getState().detached) return;
        void invoke("godot_set_bounds", { bounds: { x: 0, y: 0, width: 1, height: 1, visible: false, top: false } }).catch(() => undefined);
      }, 0);
    };
  }, [enabled, ref]);
}


const MAX_REC_S = 60;

function RecordButton({ live, web }: { live: boolean; web: boolean }) {
  const finish = useRef<Awaited<ReturnType<typeof startRecording>> | null>(null);
  const mounted = useRef(false);
  const [since, setSince] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const stop = useCallback(async () => {
    const finalize = finish.current;
    if (!finalize) return;
    finish.current = null;
    setSince(null);
    setBusy(true);
    try {
      const r = await finalize();
      toast({ kind: "success", title: "Vídeo copiado al portapapeles", detail: `${web ? "WebM" : "MP4"} · ${r.seconds.toFixed(1)} s · ${(r.bytes / 1048576).toFixed(1)} MB — pégalo en Discord, Slack o Finder` });
    } catch (e) {
      toast({ kind: "error", title: "No se pudo completar la grabación", detail: String(e) });
    } finally {
      setBusy(false);
    }
  }, [web]);
  useEffect(() => {
    if (since === null) return;
    const t = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() - since >= MAX_REC_S * 1000) void stop();
    }, 250);
    return () => window.clearInterval(t);
  }, [since, stop]);
  // The game stopped while recording: finish the clip with what we have.
  useEffect(() => { if (!live && since !== null) void stop(); }, [live, since, stop]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; void stop(); };
  }, [stop]);
  const start = async () => {
    setBusy(true);
    try {
      finish.current = await startRecording(web, (e) => {
        toast({ kind: "error", title: "Grabación interrumpida", detail: String(e) });
        void stop();
      });
      if (!mounted.current) return void stop();
      setSince(Date.now());
      setNow(Date.now());
    } catch (e) {
      toast({ kind: "error", title: "No se pudo grabar", detail: String(e) });
    } finally { setBusy(false); }
  };
  const secs = since === null ? 0 : Math.floor((now - since) / 1000);
  if (busy)
    return <span className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[11.5px] text-muted"><Loader2 size={13} className="animate-spin" /> Procesando…</span>;
  if (since !== null)
    return (
      <button onClick={() => void stop()} title="Parar y copiar el vídeo" className="flex h-7 items-center gap-1.5 rounded-md bg-error/15 px-2 font-mono text-[11px] text-error hover:bg-error/25">
        <span className="h-2 w-2 animate-pulse rounded-full bg-error" /> {String(Math.floor(secs / 60)).padStart(2, "0")}:{String(secs % 60).padStart(2, "0")}
        <Square size={10} fill="currentColor" />
      </button>
    );
  return (
    <button className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent" title="Grabar vídeo (se copia al parar)" disabled={!live} onClick={start}>
      <Video size={14} />
    </button>
  );
}
