import { ChevronLeft, ChevronRight, Copy, Gamepad2, Grid3x3, Loader2, Pause, Pencil, Play, Plus, RefreshCw, Star, Trash2, User, Wand2, X, ZoomIn, ZoomOut } from "lucide-react";
import { AnimatePresence } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  charChat, duplicateChar, generateMore, keyOf, loadChars, placeChar, selectChar, trashChar, useChars,
} from "../../features/models2d/models2d";
import { MFU, ORIGINAL_ANGLE, animFrames, charDir, hasOriginal, isStale, listAnims, poseExists, poseName, sheetsDir, type Char2D } from "../../features/models2d/spec2d";
import { assetUrl } from "../../features/studio/assets";
import { usableEngine, useEngines } from "../../features/chat/engines";
import { useSettings } from "../../stores/settingsStore";
import { useChats } from "../../features/chat/chatStore";
import { useStudio } from "../../features/studio/studio";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";
import { ContextMenu } from "../ui/ContextMenu";
import { Select } from "../ui/Select";
import { ChatView } from "../chat/ChatView";
import { useSplit } from "../../hooks/useResize";
import { NewCharDialog } from "./NewCharDialog";
import { GenerateDialog } from "./GenerateDialog";
import { ModifyDialog } from "./ModifyDialog";

const PANES = { frames: "Fotogramas", play: "Reproducir", sheet: "Hoja" } as const;
type Pane = keyof typeof PANES;
const oops = (title: string) => (e: unknown) => import("../../stores/toastStore").then(({ toast }) => toast({ kind: "error", title, detail: e instanceof Error ? e.message : String(e) }));

/** Loads an image under the project, bust-cached by the character's build time. */
function useImg(root: string, path: string, bust: number, has: boolean) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let on = true;
    if (!has) { setUrl(""); return; }
    void assetUrl(root, path).then((u) => { if (on) setUrl(`${u}&b=${bust}`); });
    return () => { on = false; };
  }, [root, path, bust, has]);
  return url;
}

const hasPose = (c: Char2D, g: number) => poseExists(c.files, g);
const posePath = (c: Char2D, g: number) => `${charDir(c.slug)}/individuales/${poseName(c.files, g)}`;

function Card({ root, c, active }: { root: string; c: Char2D; active: boolean }) {
  const url = useImg(root, `${posePath(c, 0)}`, c.source, hasPose(c, 0));
  const building = useChars((s) => !!s.building[keyOf(root, c.slug)]);
  const drawing = useChatBusy(root, c.slug);
  const made = MFU.angles.filter((g) => hasPose(c, g)).length;
  const trash = async () => {
    if (await confirmDialog({ title: `Borrar «${c.slug}»`, message: `${charDir(c.slug)} irá a la papelera y se borrará su chat.`, okLabel: "Mover a la papelera", danger: true })) await trashChar(root, c.slug).catch(oops("No se pudo borrar"));
  };
  const status = building ? "Montando hoja…" : drawing ? "Generando…" : made === 0 ? "Sin ángulos" : made < MFU.angles.length ? `${made}/${MFU.angles.length} ángulos` : isStale(c) ? "Con cambios" : "Listo";
  return (
    <ContextMenu items={[
      { label: "Duplicar", icon: Copy, onSelect: () => void duplicateChar(root, c.slug).catch(oops("No se pudo duplicar")) },
      { label: "Borrar", icon: Trash2, danger: true, onSelect: () => void trash() },
    ]}>
      <button onClick={() => selectChar(root, c.slug)} aria-current={active} className={cn("flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left", active ? "bg-accent/12" : "hover:bg-surface-2")}>
        <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md bg-surface text-faint">{url ? <img src={url} alt="" className="size-full object-contain" /> : <User size={15} />}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] text-fg">{c.name}</span>
          <span className="block truncate text-[11px] text-faint">{status}</span>
        </span>
        {(building || drawing) && <Loader2 size={12} className="shrink-0 animate-spin text-accent" />}
      </button>
    </ContextMenu>
  );
}

const useChatBusy = (root: string, slug: string) => {
  const id = useChars((s) => s.chats[keyOf(root, slug)]);
  return useChats((s) => !!(id && s.threads[id]?.busy));
};

// Muted mid-grey checkerboard (opaque, not tied to the dark app bg) so both dark and light
// sprites read their true colours — a dark sprite on a near-black board looks washed-out.
const CHECKER = "bg-[repeating-conic-gradient(#4c4f56_0_25%,#666a72_0_50%)] bg-[length:16px_16px]";

export interface ZoomTarget { url: string; label: string }

/** A clickable sprite tile. When the image does not exist yet it shows a skeleton shaped like the
 *  original (a faint, shimmering ghost) — never a broken-image "?" or a bright border. */
function Tile({ root, path, bust, label, aspect, has, original, ghost, onZoom }: { root: string; path: string; bust: number; label: string; aspect: string; has: boolean; original?: boolean; ghost?: string; onZoom: (z: ZoomTarget) => void }) {
  const url = useImg(root, path, bust, has);
  const pending = !url;
  return (
    <figure className="group flex flex-col items-center gap-1.5">
      <button type="button" disabled={pending} onClick={() => url && onZoom({ url, label })} aria-label={pending ? `${label}: generando` : `Ver ${label} en grande`}
        className={cn("relative grid w-full place-items-center overflow-hidden rounded-lg border", aspect, pending ? "border-line/40 bg-surface/40" : cn(CHECKER, original ? "border-accent ring-1 ring-accent/60" : "border-line-soft", "cursor-zoom-in hover:border-accent/70"))}>
        {pending ? (
          <>
            {ghost && <img src={ghost} alt="" className="size-full object-contain opacity-[0.12] grayscale" />}
            <span className="pointer-events-none absolute inset-0 -translate-x-full animate-[shimmer2d_1.6s_ease-in-out_infinite] bg-gradient-to-r from-transparent via-white/10 to-transparent" />
          </>
        ) : (
          <img src={url} alt={label} className="size-full object-contain transition-transform group-hover:scale-[1.03]" />
        )}
        {original && !pending && <span className="absolute left-1 top-1 flex items-center gap-1 rounded bg-accent px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-white"><Star size={9} fill="currentColor" /> Original</span>}
      </button>
      <figcaption className={cn("text-[11px]", original ? "font-medium text-accent" : "text-muted")}>{label}</figcaption>
    </figure>
  );
}

/** Frames of the selected set: the 9 turnaround angles, or one animation's frames. */
function Frames({ root, c, set, busy, onRegen, onZoom }: { root: string; c: Char2D; set: string; busy: boolean; onRegen: (anim: string) => void; onZoom: (z: ZoomTarget) => void }) {
  const ghost = useImg(root, `${posePath(c, ORIGINAL_ANGLE)}`, c.source, hasPose(c, ORIGINAL_ANGLE));
  if (set === "apose") {
    const orig = hasOriginal(c.files);
    return <div className="absolute inset-0 grid auto-rows-max grid-cols-3 gap-3 overflow-y-auto p-4 @[720px]:grid-cols-5">{MFU.angles.map((g) => <Tile key={g} root={root} path={`${posePath(c, g)}`} bust={c.source} label={`${g}°`} aspect="aspect-[3/5]" has={hasPose(c, g)} original={orig && g === ORIGINAL_ANGLE} ghost={ghost} onZoom={onZoom} />)}</div>;
  }
  const frames = animFrames(c.slug, c.files, set);
  if (frames.length === 0) {
    // Honest state: skeleton only while the agent is actually working; otherwise offer to (re)generate.
    if (busy) return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 px-4 pt-3 text-[12px] text-muted"><Loader2 size={13} className="animate-spin text-accent" /> Generando «{set}»… los fotogramas aparecerán aquí.</div>
        <div className="grid grid-cols-4 gap-3 p-4 @[720px]:grid-cols-6">{Array.from({ length: 8 }).map((_, i) => <Tile key={i} root={root} path="" bust={c.source} label={String(i + 1)} aspect="aspect-square" has={false} ghost={ghost} onZoom={onZoom} />)}</div>
      </div>
    );
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <p className="text-[12.5px] text-faint">«{set}» aún no tiene fotogramas.</p>
          <button onClick={() => onRegen(set)} className="btn-primary mt-3 inline-flex h-8 items-center gap-1.5 rounded-md px-4 text-[12.5px]"><Wand2 size={13} /> Generar «{set}»</button>
        </div>
      </div>
    );
  }
  return <div className="absolute inset-0 grid auto-rows-max grid-cols-4 gap-3 overflow-y-auto p-4 @[720px]:grid-cols-6">{frames.map((f, i) => <Tile key={f} root={root} path={f} bust={c.source} label={String(i + 1)} aspect="aspect-square" has={true} ghost={ghost} onZoom={onZoom} />)}</div>;
}

/** Resolves the project URL of several sprites (bust-cached) for playback. */
function useUrls(root: string, paths: string[], bust: number): string[] {
  const [urls, setUrls] = useState<string[]>([]);
  const key = paths.join("|");
  useEffect(() => {
    let on = true;
    void Promise.all(paths.map((p) => assetUrl(root, p).then((u) => `${u}&b=${bust}`, () => ""))).then((us) => { if (on) setUrls(us.filter(Boolean)); });
    return () => { on = false; };
  }, [root, key, bust]); // eslint-disable-line react-hooks/exhaustive-deps
  return urls;
}

/** Loops the frames of the selected set (an animation, or a turntable of the angles). */
function Player({ root, c, set }: { root: string; c: Char2D; set: string }) {
  const paths = set === "apose"
    ? MFU.angles.filter((g) => hasPose(c, g)).map((g) => `${posePath(c, g)}`)
    : animFrames(c.slug, c.files, set);
  const urls = useUrls(root, paths, c.source);
  const [playing, setPlaying] = useState(true);
  const [fps, setFps] = useState(set === "apose" ? 8 : 10);
  const [step, setStep] = useState(0);
  // The turnaround plays as a ping-pong (0°→180°→0°) so it doesn't "snap" back; animations loop.
  const order = useMemo(() => {
    const fwd = urls.map((_, k) => k);
    if (set !== "apose" || fwd.length < 3) return fwd;
    return [...fwd, ...fwd.slice(1, -1).reverse()];
  }, [urls.length, set]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setStep(0); }, [set]);
  useEffect(() => {
    if (!playing || order.length < 2) return;
    const t = window.setInterval(() => setStep((x) => (x + 1) % order.length), 1000 / fps);
    return () => window.clearInterval(t);
  }, [playing, fps, order.length]);
  const cur = order[step] ?? 0;
  if (urls.length === 0) return <div className="grid h-full place-items-center p-8 text-center text-[12.5px] text-faint">Genera los fotogramas para reproducir la animación.</div>;
  return (
    <div className="flex h-full flex-col">
      <div className={cn("relative min-h-0 flex-1", CHECKER)}>
        {urls.map((u, idx) => <img key={u} src={u} alt="" className="absolute inset-0 m-auto max-h-full max-w-full object-contain" style={{ opacity: idx === cur ? 1 : 0 }} />)}
      </div>
      <div className="flex h-11 shrink-0 items-center gap-2 border-t border-line px-3">
        <button onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pausar" : "Reproducir"} className="grid size-8 place-items-center rounded-md bg-surface-2 text-fg hover:bg-line">{playing ? <Pause size={14} /> : <Play size={14} />}</button>
        <span className="tabular-nums text-[11.5px] text-muted">{cur + 1}/{urls.length}</span>
        <div className="flex-1" />
        <span className="text-[11px] text-faint">Velocidad</span>
        {[6, 10, 15, 24].map((f) => <button key={f} onClick={() => setFps(f)} className={cn("h-6 rounded px-2 text-[11px]", fps === f ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>{f} fps</button>)}
      </div>
    </div>
  );
}

/** Strip of the SELECTED set at the top: the 9 turnaround angles, or the chosen animation's frames. */
function AngleStrip({ root, c, set, onZoom }: { root: string; c: Char2D; set: string; onZoom: (z: ZoomTarget) => void }) {
  const orig = hasOriginal(c.files);
  const items: { path: string; label: string; has: boolean; original?: boolean }[] = set === "apose"
    ? MFU.angles.map((g) => ({ path: posePath(c, g), label: `${g}°`, has: hasPose(c, g), original: orig && g === ORIGINAL_ANGLE }))
    : animFrames(c.slug, c.files, set).map((f, i) => ({ path: f, label: String(i + 1), has: true }));
  if (items.length === 0) return null;
  return (
    <div className="shrink-0 border-b border-line bg-bg-2/60">
      <div className="flex items-center gap-2 overflow-x-auto px-3 py-2">
        {items.map((it) => <StripThumb key={it.path} root={root} bust={c.source} {...it} onZoom={onZoom} />)}
      </div>
    </div>
  );
}

function StripThumb({ root, path, bust, label, has, original, onZoom }: { root: string; path: string; bust: number; label: string; has: boolean; original?: boolean; onZoom: (z: ZoomTarget) => void }) {
  const url = useImg(root, path, bust, has);
  return (
    <button type="button" disabled={!url} onClick={() => url && onZoom({ url, label })} title={label}
      className={cn("relative grid h-20 w-12 shrink-0 place-items-center overflow-hidden rounded-md border", CHECKER, original ? "border-accent ring-1 ring-accent/60" : "border-line-soft", url ? "cursor-zoom-in hover:border-accent/70" : "")}>
      {url ? <img src={url} alt={label} className="size-full object-contain" /> : <span className="text-[9px] text-faint">{label}</span>}
      <span className={cn("absolute inset-x-0 bottom-0 bg-black/45 py-px text-center text-[8.5px]", original ? "text-white" : "text-white/85")}>{original ? "orig" : label}</span>
    </button>
  );
}

/** Full-screen viewer with wheel zoom, drag-to-pan and ←/→ to walk the set's frames. */
function Zoom({ target, gallery, onClose }: { target: ZoomTarget; gallery?: readonly ZoomTarget[]; onClose: () => void }) {
  // Walk siblings only when the opened image is part of the current set; a lone image (e.g. a sheet) stays single.
  const list = gallery?.some((g) => g.url === target.url) ? gallery : [target];
  const [idx, setIdx] = useState(() => Math.max(0, list.findIndex((g) => g.url === target.url)));
  const [s, setS] = useState(1);
  const [t, setT] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const clamp = (v: number) => Math.min(8, Math.max(0.3, v));
  const reset = () => { setS(1); setT({ x: 0, y: 0 }); };
  const cur = list[idx] ?? target;
  const go = (d: number) => { if (list.length < 2) return; setIdx((i) => (i + d + list.length) % list.length); reset(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [list.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const onWheel = (e: React.WheelEvent) => { e.preventDefault(); setS((v) => clamp(v * (e.deltaY < 0 ? 1.12 : 0.89))); };
  const onDown = (e: React.PointerEvent) => { drag.current = { x: e.clientX, y: e.clientY, tx: t.x, ty: t.y }; (e.target as Element).setPointerCapture?.(e.pointerId); };
  const onMove = (e: React.PointerEvent) => { if (drag.current) setT({ x: drag.current.tx + e.clientX - drag.current.x, y: drag.current.ty + e.clientY - drag.current.y }); };
  const onUp = () => { drag.current = null; };
  const btn = "grid size-9 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20";
  const nav = "absolute top-1/2 z-10 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20";
  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-black/85 backdrop-blur-sm">
      <div className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 text-[12px] font-medium text-white/80">{cur.label}{list.length > 1 ? ` · ${idx + 1}/${list.length}` : ""} · {Math.round(s * 100)}%</div>
      <button onClick={onClose} aria-label="Cerrar" className="absolute right-4 top-4 z-10 grid size-9 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"><X size={18} /></button>
      {list.length > 1 && <>
        <button onClick={() => go(-1)} aria-label="Anterior" className={cn(nav, "left-4")}><ChevronLeft size={22} /></button>
        <button onClick={() => go(1)} aria-label="Siguiente" className={cn(nav, "right-4")}><ChevronRight size={22} /></button>
      </>}
      <div className="min-h-0 flex-1 overflow-hidden" onClick={onClose} onWheel={onWheel}>
        <img src={cur.url} alt={cur.label} draggable={false}
          onClick={(e) => e.stopPropagation()} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}
          style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${s})`, cursor: drag.current ? "grabbing" : "grab" }}
          className={cn("mx-auto h-full max-h-[86vh] select-none object-contain rounded-lg", CHECKER)} />
      </div>
      <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-xl bg-black/50 p-1.5">
        <button onClick={() => setS((v) => clamp(v * 0.8))} aria-label="Alejar" className={btn}><ZoomOut size={16} /></button>
        <button onClick={reset} aria-label="Restablecer" className={btn}><RefreshCw size={15} /></button>
        <button onClick={() => setS((v) => clamp(v * 1.25))} aria-label="Acercar" className={btn}><ZoomIn size={16} /></button>
      </div>
    </div>
  );
}

/** Assembled sheet of the selected set: A-Pose (9x1 / 3x3) or the animation's single row. */
function SheetView({ root, c, set, onZoom }: { root: string; c: Char2D; set: string; onZoom: (z: ZoomTarget) => void }) {
  const [layout, setLayout] = useState<"9x1" | "3x3">("9x1");
  const apose = set === "apose";
  const name = apose ? `apose-${layout}.webp` : `${set}.webp`;
  const has = c.files.some((f) => f.endsWith(`laminas/${name}`));
  const url = useImg(root, `${sheetsDir(c.slug)}/${name}`, c.built, has);
  return (
    <div className="flex h-full flex-col">
      {apose && <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line-soft px-3">
        {(["9x1", "3x3"] as const).map((l) => <button key={l} onClick={() => setLayout(l)} className={cn("h-6 rounded px-2 text-[11.5px]", layout === l ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>{l}</button>)}
      </div>}
      <div className={cn("min-h-0 flex-1 overflow-auto p-3", CHECKER)}>
        {url ? <img src={url} alt="Hoja de sprites" onClick={() => onZoom({ url, label: apose ? `Hoja ${layout}` : set })} className="mx-auto max-w-full cursor-zoom-in" /> : <p className="grid h-full place-items-center text-center text-[12.5px] text-faint">Monta la hoja cuando tengas {apose ? "los ángulos" : "los fotogramas"}.</p>}
      </div>
    </div>
  );
}

function Side({ root, c }: { root: string; c: Char2D }) {
  const width = useChars((s) => s.sideWidth);
  const id = useChars((s) => s.chats[keyOf(root, c.slug)]);
  const busy = useChatBusy(root, c.slug);
  const known = useChats((s) => !!(id && s.threads[id]?.model));
  useEffect(() => { if (!known) charChat(root, c.slug); }, [root, c.slug, known]);
  const resize = useSplit("x", width, 280, 640, -1, (sideWidth) => useChars.setState({ sideWidth }));
  return (
    <>
      <div role="separator" aria-orientation="vertical" onPointerDown={resize} className="relative z-10 -mr-1.5 w-1.5 shrink-0 cursor-col-resize hover:bg-accent/60" />
      <aside style={{ width }} className="flex max-w-[50%] shrink-0 flex-col border-l border-line bg-bg-2">
        <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line px-3 text-[12.5px] font-semibold text-fg">Chat {busy && <span className="flex items-center gap-1.5 font-normal text-muted"><Loader2 size={11} className="animate-spin text-accent" /> Generando…</span>}</div>
        <div className="min-h-0 flex-1">{known && id && <ChatView key={id} id={id} />}</div>
      </aside>
    </>
  );
}

function Detail({ root, c }: { root: string; c: Char2D }) {
  const [set, setSet] = useState("apose");
  const [pane, setPane] = useState<Pane>("frames");
  const [placing, setPlacing] = useState(false);
  const [gen, setGen] = useState(false);
  const [modify, setModify] = useState(false);
  const [zoom, setZoom] = useState<ZoomTarget | null>(null);
  const anims = listAnims(c.files);
  const animsKey = anims.join();
  useEffect(() => { if (set !== "apose" && !anims.includes(set)) setSet("apose"); }, [animsKey, set]); // eslint-disable-line react-hooks/exhaustive-deps
  const busy = useChatBusy(root, c.slug);
  const ai = useChars((s) => s.ai);
  const fallback = useSettings((s) => s.engine);
  useEngines((s) => s.byEngine);
  const engine = usableEngine(ai.engine, fallback);
  const regen = (anim: string) => void generateMore(root, c.slug, { anims: [anim], redoAngles: false, description: "", engine, efforts: ai.efforts, preserve: true, refs: [], view: 90 });
  const place = async () => {
    setPlacing(true);
    try {
      const dest = await placeChar(root, c.slug);
      useStudio.getState().bump();
      import("../../stores/toastStore").then(({ toast }) => toast({ kind: "success", title: "Sprites en el juego", detail: `En ${dest}` }));
    } catch (e) { oops("No se pudo implementar")(e); } finally { setPlacing(false); }
  };
  const canPlace = c.files.some((f) => f.endsWith("laminas/apose-9x1.webp"));
  const options = [{ value: "apose", label: "A-Pose · 9 ángulos" }, ...anims.map((a) => ({ value: a, label: a }))];
  // Ordered gallery of the current set, so the big viewer can walk it with ←/→.
  const galAngles = set === "apose" ? MFU.angles.filter((g) => hasPose(c, g)) : [];
  const galPaths = set === "apose" ? galAngles.map((g) => posePath(c, g)) : animFrames(c.slug, c.files, set);
  const galUrls = useUrls(root, galPaths, c.source);
  const gallery: ZoomTarget[] = galUrls.map((url, i) => ({ url, label: set === "apose" ? `${galAngles[i]}°` : String(i + 1) }));
  return (
    <>
      <section className="@container relative flex min-w-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-line"><div className="flex h-10 items-center gap-1.5 px-2">
          <Select ariaLabel="Conjunto" value={set} onChange={setSet} options={options} />
          <button title="Generar más: ángulos, correr, atacar… (varios a la vez)" onClick={() => setGen(true)} className="flex h-7 items-center gap-1 rounded-md px-2 text-[12px] text-accent hover:bg-surface-2"><Wand2 size={13} /> <span className="hidden @min-[560px]:inline">Generar</span></button>
          <span className="mx-0.5 h-4 w-px bg-line" />
          <div className="flex gap-0.5" role="tablist">
            {(Object.keys(PANES) as Pane[]).map((p) => <button key={p} role="tab" aria-selected={pane === p} onClick={() => setPane(p)} className={cn("h-7 rounded-md px-2.5 text-[12px]", pane === p ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>{PANES[p]}</button>)}
          </div>
          <div className="flex-1" />
          <button title={`Modificar ${set === "apose" ? "los ángulos" : `«${set}»`}: escribe el cambio y el agente lo aplica sobre lo actual`} onClick={() => setModify(true)} className="flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] text-fg-2 hover:bg-surface-2"><Pencil size={13} /> <span className="hidden @min-[520px]:inline">Modificar</span></button>
          <button onClick={() => void place()} disabled={!canPlace || placing} aria-label="Implementar" title="Monta las hojas y copia el personaje, organizado, a assets/sprites del juego" className="btn-primary flex h-7 items-center gap-1.5 rounded-md px-3 text-[12px] disabled:opacity-40">{placing ? <Loader2 size={13} className="animate-spin" /> : <Gamepad2 size={13} />} <span className="hidden @min-[400px]:inline">Implementar</span></button>
        </div></div>
        <AngleStrip root={root} c={c} set={set} onZoom={setZoom} />
        <div className="relative min-h-0 flex-1">{pane === "sheet" ? <SheetView root={root} c={c} set={set} onZoom={setZoom} /> : pane === "play" ? <Player root={root} c={c} set={set} /> : <Frames root={root} c={c} set={set} busy={busy} onRegen={regen} onZoom={setZoom} />}</div>
        <AnimatePresence>{zoom && <Zoom target={zoom} gallery={gallery} onClose={() => setZoom(null)} />}</AnimatePresence>
      </section>
      <Side root={root} c={c} />
      <AnimatePresence>{gen && <GenerateDialog root={root} slug={c.slug} onClose={() => { setGen(false); void loadChars(root); }} />}</AnimatePresence>
      <AnimatePresence>{modify && <ModifyDialog root={root} slug={c.slug} set={set} onClose={() => { setModify(false); void loadChars(root); }} />}</AnimatePresence>
    </>
  );
}

const NONE: Char2D[] = [];

/** 2D character tab: turnarounds the chosen agent draws (9 angles, MFU pattern), assembled into sheets. */
export function Models2DView({ root }: { root: string }) {
  const items = useChars((s) => s.items[root]) ?? NONE;
  const picked = useChars((s) => s.selected[root]);
  const [creating, setCreating] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const c = items.find((x) => x.slug === picked) ?? items[0];
  useEffect(() => {
    // The EOD brain (reference sheets + standards) is ALWAYS on: install it silently into every project
    // so every generation is guided by it. Copying the sheets needs no Node, so this never blocks.
    void import("@tauri-apps/api/core").then(({ invoke }) => invoke("eod_install_brain", { root })).catch(() => undefined);
    const look = () => void loadChars(root).then(() => setLoaded(true), oops("No se pudieron leer los personajes"));
    look();
    const t = window.setInterval(() => { if (!document.hidden) void loadChars(root).catch(() => undefined); }, 1500);
    return () => window.clearInterval(t);
  }, [root]);
  return (
    <div data-resize-hold className="absolute inset-0 flex min-h-0 flex-col">
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-52 shrink-0 flex-col border-r border-line bg-bg-2">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3">
            <span className="text-[12.5px] font-semibold text-fg">Personajes 2D</span>
            <button onClick={() => setCreating(true)} className="flex h-6 items-center gap-1 rounded-md bg-surface-2 px-2 text-[11.5px] text-fg hover:bg-line"><Plus size={12} /> Nuevo</button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto py-1">{items.map((x) => <Card key={x.slug} root={root} c={x} active={x.slug === c?.slug} />)}</div>
        </aside>
        {c ? <Detail key={c.slug} root={root} c={c} /> : loaded && (
          <div className="grid flex-1 place-items-center p-8 text-center">
            <div className="max-w-sm">
              <Grid3x3 size={26} className="mx-auto text-accent" />
              <h2 className="mt-3 text-[15px] font-semibold text-fg">Crea tu primer personaje 2D</h2>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">Describe un personaje o parte de un diseño. El agente que elijas dibuja el turnaround de 9 ángulos con el mismo patrón, y aquí lo ves, montas la hoja y lo pones en el juego.</p>
              <button onClick={() => setCreating(true)} className="btn-primary mt-4 h-8 rounded-md px-4 text-[12.5px]">Nuevo personaje</button>
            </div>
          </div>
        )}
      </div>
      <AnimatePresence>{creating && <NewCharDialog root={root} onClose={() => setCreating(false)} />}</AnimatePresence>
    </div>
  );
}
