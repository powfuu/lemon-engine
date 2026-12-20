import { useShallow } from "zustand/react/shallow";
import { screenshot, startRecording } from "../../features/godot/capture";
import { motion } from "framer-motion";
import { Camera, Loader2, Video, Maximize2, Minimize2, Pause, Play, RotateCw, Square, StepForward } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { rememberBounds, setGameFrame, useGodot } from "../../features/godot/godotStore";
import { RESOLUTIONS, command, fitRect, type Size } from "../../features/godot/viewport";
import { fs } from "../../services/workspace";
import { toast } from "../../stores/toastStore";
import { Select } from "../ui/Select";
import { nativeVisible } from "../../features/godot/urls";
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
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return box;
}

const tbtn = "grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent";

export function GodotPanel({ root }: { root: string | null }) {
  const g = useGodot(useShallow(({ log: _log, ...state }) => state));
  const { gameRes, gameScale, viewportMax, set } = useUi();
  const [loaded, setLoaded] = useState(false);
  const [paused, setPaused] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const game = useRef<HTMLDivElement>(null);
  const boxSize = useBoxSize(box);
  const projectSize = useProjectSize(root);
  const preset = RESOLUTIONS.find((r) => r.id === gameRes) ?? RESOLUTIONS[0]!;
  // Native Godot is a child HWND on Windows: let it follow the complete
  // available panel on resize instead of preserving a fixed 16:9 letterbox.
  // Web keeps the proportional preview selected by the user.
  const rect = g.mode === "web"
    ? fitRect(boxSize, preset.id === "project" ? projectSize : preset, gameScale)
    : { x: 0, y: 0, w: boxSize.w, h: boxSize.h };
  const native = g.mode !== "web";
  useEffect(() => { if (g.mode === "native") g.setMode("integrated"); }, [g.mode]);
  const live = native && g.status === "running";
  const [readyToken, setReadyToken] = useState<number>();
  const canCapture = live || (!native && g.status === "running" && readyToken === g.reloadToken);
  useNativeBounds(game, !!root && native);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (native) return;
    const receive = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || typeof e.data !== "string") return;
      if (e.data === "[LemonReady]") {
        setGameFrame(frame.current.contentWindow);
        setReadyToken(g.reloadToken);
      }
      if (e.data.startsWith("[LemonPending] ")) useGodot.setState({ pendingChange: e.data.slice(15) });
    };
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
      setGameFrame(null);
    };
  }, [native, g.reloadToken]);
  useEffect(() => setPaused(false), [g.status]);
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
        {g.pendingChange && g.status === "running" && <span className="truncate text-xs text-warning" title={g.pendingChange}>Reinicio pendiente</span>}
        <button className={tbtn} title="Reiniciar juego" onClick={() => { setLoaded(false); void g.reload(); }} disabled={g.status === "exporting"}><RotateCw size={14} /></button>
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
            {native ? (
              <div className="absolute inset-0 flex items-center justify-center text-[12.5px] text-faint">
                {g.status === "running" ? (isMac ? "" : "Iniciando viewport de Godot…") : g.status === "exporting" ? "Iniciando Godot…" : "Juego detenido. Pulsa Jugar para iniciarlo."}
                {isMac && live && <InputCapture />}
              </div>
            ) : g.webUrl ? (
              <motion.iframe ref={frame} key={g.reloadToken} src={g.webUrl} aria-label="Juego" allow="autoplay; fullscreen; gamepad" initial={{ opacity: 0 }} animate={{ opacity: loaded ? 1 : 0 }} transition={{ duration: 0.18 }} onLoad={() => setLoaded(true)} className="h-full w-full bg-black" />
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
function useNativeBounds(ref: React.RefObject<HTMLDivElement | null>, enabled: boolean) {
  useEffect(() => {
    if (!enabled || !isTauri) return;
    const win = getCurrentWindow();
    let raf = 0;
    let alive = true;
    // macOS: the game is a separate window; it follows Lemon Engine (hidden when another app is in front
    // or the editor is minimised). Windows embeds it as a child window, which follows the parent itself.
    let active = true;
    let minimized = false;
    let blur = 0;
    const sync = () => {
      raf = 0;
      const el = ref.current;
      if (!el || !alive) return;
      const r = el.getBoundingClientRect();
      const { activeDoc, settingsOpen, overlays } = useUi.getState();
      const b = {
        x: r.x, y: r.y, width: r.width, height: r.height,
        visible: active && !minimized && nativeVisible({ hidden: document.hidden, tab: activeDoc === "game" ? "juego" : activeDoc, panelOpen: !settingsOpen && overlays === 0, mode: "native" }) && r.width > 1 && r.height > 1,
        top: true,
      };
      rememberBounds(b);
      const { mode, ptyId } = useGodot.getState();
      void invoke("godot_set_bounds", { bounds: b }).catch((error) => {
        const current = useGodot.getState();
        if (alive && ptyId !== undefined && current.ptyId === ptyId && current.mode === mode && current.status === "running") {
          current.stop();
          if (isWindows) {
            toast({ kind: "info", title: "Nativo no pudo integrarse", detail: "Se abrió Web automáticamente para mantener el juego visible." });
            current.setMode("web");
          } else useGodot.setState({ status: "error", message: String(error) });
        }
      });
    };
    const schedule = () => { if (alive && !raf) raf = requestAnimationFrame(sync); };
    const ro = new ResizeObserver(schedule);
    if (ref.current) ro.observe(ref.current);
    const un: Array<() => void> = [];
    const track = (p: Promise<() => void>) => void p.then((f) => (alive ? un.push(f) : f()));
    track(win.onMoved(schedule));
    track(win.onResized(schedule));
    track(win.onScaleChanged(schedule));
    // The game window stays above the editor even when Lemon Engine loses focus; it only hides when the
    // editor is minimised/hidden, another center tab is active, or a modal is open.
    if (isMac) {
      track(win.onFocusChanged(({ payload }) => {
        window.clearTimeout(blur);
        if (payload) { active = true; schedule(); }
        else blur = window.setTimeout(() => { active = false; schedule(); }, 250);
      }));
      void win.isFocused().then((f) => { active = f; schedule(); });
    }
    // Re-assert position/visibility so the game never stays hidden or misplaced (Stage Manager, late
    // window on Windows) and notice minimising, which fires no event on every platform.
    const tick = window.setInterval(() => {
      void win.isMinimized().then((m) => { if (m !== minimized) { minimized = m; } schedule(); }, schedule);
    }, isWindows ? 200 : 500);
    const unsub = useUi.subscribe(schedule);
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      alive = false;
      window.clearInterval(tick);
      window.clearTimeout(blur);
      ro.disconnect();
      cancelAnimationFrame(raf);
      un.forEach((f) => f());
      unsub();
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("resize", schedule);
      // Panel unmounted (other right tab): hide the native window.
      void invoke("godot_set_bounds", { bounds: { x: 0, y: 0, width: 1, height: 1, visible: false, top: false } }).catch(() => undefined);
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
      toast({ kind: "success", title: "Vídeo copiado al portapapeles", detail: `MP4 · ${r.seconds.toFixed(1)} s · ${(r.bytes / 1048576).toFixed(1)} MB — pégalo en Discord, Slack o Finder` });
    } catch (e) {
      toast({ kind: "error", title: "No se pudo completar la grabación", detail: String(e) });
    } finally {
      setBusy(false);
    }
  }, []);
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
