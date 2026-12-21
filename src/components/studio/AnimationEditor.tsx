import { ChevronLeft, ChevronRight, Copy, Grid3x3, Layers, Pause, Play, Plus, Repeat, Save, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invalidateImages, loadImage, useAssets } from "../../features/studio/assets";
import { addSheetAnimation, parseSpriteFrames, sliceGrid, writeSpriteFrames, type Animation, type Frame, type SpriteFramesDoc } from "../../features/studio/spriteFrames";
import { fs } from "../../services/workspace";
import { useUi } from "../../stores/uiStore";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { Modal } from "../ui/Modal";
import { Select } from "../ui/Select";

/** Draws one frame (whole texture or atlas region) centred on a canvas, optionally as onion skin. */
async function drawFrame(ctx: CanvasRenderingContext2D, root: string, f: Frame, zoom: number, alpha = 1) {
  const img = await loadImage(root, f.texture.path);
  const [sx, sy, sw, sh] = f.texture.region ?? [0, 0, img.naturalWidth, img.naturalHeight];
  const w = sw * zoom;
  const h = sh * zoom;
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, sx, sy, sw, sh, Math.round((ctx.canvas.width - w) / 2), Math.round((ctx.canvas.height - h) / 2), w, h);
  ctx.globalAlpha = 1;
}

function FrameThumb({ root, f }: { root: string; f: Frame }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    void loadImage(root, f.texture.path).then(() => {
      const ctx = c.getContext("2d")!;
      ctx.clearRect(0, 0, c.width, c.height);
      const [, , sw, sh] = f.texture.region ?? [0, 0, 64, 64];
      void drawFrame(ctx, root, f, Math.min(c.width / sw, c.height / sh));
    }, () => undefined);
  }, [root, f]);
  return <canvas ref={ref} width={64} height={64} className="h-16 w-16" />;
}

/** Grid slicer: pick a sheet, set columns/rows, preview the cuts, create the animation. */
function SheetDialog({ root, initial, onDone, onClose }: { root: string; initial?: string; onDone: (name: string, path: string, regions: ReturnType<typeof sliceGrid>, fps: number) => void; onClose: () => void }) {
  const items = useAssets((s) => s.items);
  const images = useMemo(() => items.filter((a) => a.width && a.kind !== "animation"), [items]);
  const [path, setPath] = useState(initial ?? (images[0] ? `res://${images[0].path}` : ""));
  const [g, setG] = useState({ cols: 4, rows: 1, margin: 0, sep: 0 });
  const [name, setName] = useState("nueva");
  const [fps, setFps] = useState(10);
  const [img, setImg] = useState<HTMLImageElement>();
  useEffect(() => { if (path) void loadImage(root, path).then(setImg, () => setImg(undefined)); }, [root, path]);
  const regions = img ? sliceGrid({ w: img.naturalWidth, h: img.naturalHeight }, g) : [];
  const scale = img ? Math.min(560 / img.naturalWidth, 300 / img.naturalHeight, 8) : 1;
  const num = (k: keyof typeof g, label: string, min = 0) => (
    <label className="flex flex-col gap-1 text-[11.5px] text-muted">{label}
      <input type="number" min={min} value={g[k]} onChange={(e) => setG({ ...g, [k]: Math.max(min, Number(e.target.value) || min) })} className="h-8 w-20 rounded-md bg-bg px-2 text-[12.5px] text-fg focus:outline-none focus:ring-1 focus:ring-accent" />
    </label>
  );
  return (
    <Modal title="Nueva animación desde spritesheet" onClose={onClose} width={640}>
      <div className="flex flex-col gap-4 p-5">
        <Select ariaLabel="Imagen" value={path} onChange={setPath} searchable options={images.map((a) => ({ value: `res://${a.path}`, label: a.path, hint: `${a.width}×${a.height}` }))} />
        <div className="relative mx-auto bg-[conic-gradient(var(--color-surface)_25%,var(--color-bg-2)_0_50%,var(--color-surface)_0_75%,var(--color-bg-2)_0)] bg-[length:12px_12px]" style={img && { width: img.naturalWidth * scale, height: img.naturalHeight * scale }}>
          {img && <img src={img.src} alt="" className="h-full w-full [image-rendering:pixelated]" />}
          {regions.map(([x, y, w, h], i) => (
            <div key={i} style={{ left: x * scale, top: y * scale, width: w * scale, height: h * scale }} className="absolute border border-accent/80">
              <span className="absolute left-0.5 top-0 text-[9px] font-semibold text-accent">{i + 1}</span>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          {num("cols", "Columnas", 1)}{num("rows", "Filas", 1)}{num("margin", "Margen")}{num("sep", "Separación")}
          <label className="flex flex-col gap-1 text-[11.5px] text-muted">FPS
            <input type="number" min={1} value={fps} onChange={(e) => setFps(Math.max(1, Number(e.target.value) || 1))} className="h-8 w-20 rounded-md bg-bg px-2 text-[12.5px] text-fg focus:outline-none focus:ring-1 focus:ring-accent" />
          </label>
          <label className="flex flex-1 flex-col gap-1 text-[11.5px] text-muted">Nombre
            <input value={name} onChange={(e) => setName(e.target.value)} className="h-8 rounded-md bg-bg px-2 text-[12.5px] text-fg focus:outline-none focus:ring-1 focus:ring-accent" />
          </label>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[11.5px] text-muted">{regions.length} fotogramas de {regions[0]?.[2] ?? 0}×{regions[0]?.[3] ?? 0} px</span>
          <div className="flex gap-2">
            <button onClick={onClose} className="h-8 rounded-md px-3 text-[12.5px] hover:bg-surface-2 bg-surface-2/60">Cancelar</button>
            <button disabled={!regions.length || !name.trim()} onClick={() => onDone(name.trim(), path, regions, fps)} className="h-8 rounded-md btn-primary px-4 text-[12.5px] disabled:opacity-50">Crear animación</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Editor for Godot SpriteFrames (.tres, or embedded in a .tscn): play, inspect and edit animations. */
export function AnimationEditor({ root, file }: { root: string; file: string }) {
  const [text, setText] = useState<string>();
  const [doc, setDoc] = useState<SpriteFramesDoc>();
  const [error, setError] = useState<string>();
  const [cur, setCur] = useState(0);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [zoom, setZoom] = useState(4);
  const [onion, setOnion] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [, bump] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const seed = useUi((s) => s.sheetSeed);
  const drag = useRefDrag();

  const load = useCallback(async () => {
    try {
      const { text } = await fs.read({ game: root, studio: null }, file);
      setText(text);
      setDoc(parseSpriteFrames(text));
      setDirty(false);
    } catch (e) {
      setError(String(e));
    }
  }, [root, file]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (seed && doc) { setSheet(true); } }, [seed, doc]);

  const anim: Animation | undefined = doc?.animations[cur];
  const edit = (fn: (a: Animation, d: SpriteFramesDoc) => void) => {
    if (!doc || !anim) return;
    fn(anim, doc);
    setDirty(true);
    bump((n) => n + 1);
  };

  // Playback honouring FPS and per-frame duration.
  useEffect(() => {
    if (!playing || !anim?.frames.length) return;
    const f = anim.frames[Math.min(frame, anim.frames.length - 1)]!;
    const t = window.setTimeout(() => {
      const next = frame + 1;
      if (next < anim.frames.length) setFrame(next);
      else if (anim.loop) setFrame(0);
      else setPlaying(false);
    }, (1000 / Math.max(0.1, anim.speed)) * f.duration);
    return () => window.clearTimeout(t);
  }, [playing, frame, anim, anim?.speed, anim?.loop]);

  // Render the current frame (+ previous one as onion skin).
  useEffect(() => {
    const c = canvas.current;
    const w = wrap.current;
    if (!c || !w || !anim) return;
    c.width = w.clientWidth;
    c.height = w.clientHeight;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    const f = anim.frames[frame];
    if (!f) return;
    void (async () => {
      if (onion && anim.frames.length > 1) await drawFrame(ctx, root, anim.frames[(frame - 1 + anim.frames.length) % anim.frames.length]!, zoom, 0.3);
      await drawFrame(ctx, root, f, zoom);
    })().catch(() => undefined);
  });

  const save = useCallback(async () => {
    if (!doc || text === undefined) return;
    try {
      const out = writeSpriteFrames(text, doc);
      await fs.write({ game: root, studio: null }, file, out);
      setText(out);
      setDoc(parseSpriteFrames(out));
      setDirty(false);
      invalidateImages();
      toast({ kind: "success", title: "Animaciones guardadas", detail: "El juego se recarga con los cambios." });
    } catch (e) {
      toast({ kind: "error", title: "No se pudo guardar", detail: String(e) });
    }
  }, [doc, text, root, file]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); void save(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  if (error) return <div className="p-6 text-[12.5px] text-error">{error}</div>;
  if (!doc) return <div className="p-6 text-[12.5px] text-faint">Cargando animaciones…</div>;
  const sel = anim?.frames[frame];

  return (
    <div data-resize-hold className="absolute inset-0 flex">
      <aside className="flex w-52 shrink-0 flex-col border-r border-line-soft">
        <div className="flex h-9 items-center justify-between border-b border-line-soft px-3">
          <span className="term-heading">Animaciones</span>
          <button title="Nueva animación vacía" onClick={() => { doc.animations.push({ name: `anim_${doc.animations.length + 1}`, speed: 10, loop: true, frames: [] }); setCur(doc.animations.length - 1); setDirty(true); bump((n) => n + 1); }} className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"><Plus size={13} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {doc.animations.map((a, i) => (
            <div key={i} className={cn("group flex items-center gap-1 px-2", i === cur ? "bg-accent/15" : "hover:bg-surface")}>
              <input value={a.name} onFocus={() => { setCur(i); setFrame(0); }} onChange={(e) => { a.name = e.target.value; setDirty(true); bump((n) => n + 1); }} className="min-w-0 flex-1 bg-transparent py-1.5 text-[12.5px] text-fg outline-none" />
              <span className="text-[10.5px] text-faint">{a.frames.length}</span>
              <button title="Duplicar" onClick={() => { doc.animations.splice(i + 1, 0, structuredClone({ ...a, name: `${a.name}_copia` })); setDirty(true); bump((n) => n + 1); }} className="rounded p-0.5 text-muted opacity-0 hover:text-fg group-hover:opacity-100"><Copy size={11} /></button>
              <button title="Eliminar" onClick={() => { doc.animations.splice(i, 1); setCur(0); setFrame(0); setDirty(true); bump((n) => n + 1); }} className="rounded p-0.5 text-muted opacity-0 hover:text-error group-hover:opacity-100"><Trash2 size={11} /></button>
            </div>
          ))}
        </div>
        <button onClick={() => setSheet(true)} className="m-2 flex h-8 items-center justify-center gap-1.5 rounded-md text-[12px] hover:bg-surface-2 bg-surface-2/60"><Grid3x3 size={13} /> Desde spritesheet…</button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line-soft px-2 text-[12px]">
          <button title="Anterior" onClick={() => { setPlaying(false); setFrame((f) => (anim?.frames.length ? (f - 1 + anim.frames.length) % anim.frames.length : 0)); }} className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><ChevronLeft size={14} /></button>
          <button title={playing ? "Pausar" : "Reproducir"} onClick={() => setPlaying(!playing)} className="grid h-7 w-7 place-items-center rounded-md text-fg hover:bg-surface-2">{playing ? <Pause size={14} /> : <Play size={14} />}</button>
          <button title="Siguiente" onClick={() => { setPlaying(false); setFrame((f) => (anim?.frames.length ? (f + 1) % anim.frames.length : 0)); }} className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><ChevronRight size={14} /></button>
          <span className="w-16 text-center text-[11.5px] text-muted">{anim?.frames.length ? `${frame + 1} / ${anim.frames.length}` : "—"}</span>
          <div className="mx-1 h-4 w-px bg-line" />
          {anim && (
            <>
              <label className="flex items-center gap-1.5 text-muted">FPS
                <input type="number" min={0.1} step={1} value={anim.speed} onChange={(e) => edit((a) => { a.speed = Math.max(0.1, Number(e.target.value) || 1); })} className="h-7 w-14 rounded-md bg-bg px-1.5 text-fg focus:outline-none focus:ring-1 focus:ring-accent" />
              </label>
              <button title="Bucle" onClick={() => edit((a) => { a.loop = !a.loop; })} className={cn("flex h-7 items-center gap-1 rounded-md px-2", anim.loop ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2")}><Repeat size={13} /> Bucle</button>
            </>
          )}
          <button title="Onion skin (fotograma anterior)" onClick={() => setOnion(!onion)} className={cn("flex h-7 items-center gap-1 rounded-md px-2", onion ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2")}><Layers size={13} /> Onion</button>
          <div className="flex-1" />
          <Select ariaLabel="Zoom" className="w-24" value={String(zoom)} onChange={(v) => setZoom(Number(v))} options={[1, 2, 3, 4, 6, 8, 12].map((z) => ({ value: String(z), label: `${z * 100} %` }))} />
          <button onClick={() => void save()} disabled={!dirty} title="Guardar (⌘S)" className="ml-1 flex h-7 items-center gap-1.5 rounded-md btn-primary px-3 disabled:bg-surface-2 disabled:font-normal disabled:text-faint"><Save size={13} /> {dirty ? "Guardar" : "Guardado"}</button>
        </div>
        <div ref={wrap} className="relative min-h-0 flex-1 bg-[conic-gradient(var(--color-surface)_25%,var(--color-bg-2)_0_50%,var(--color-surface)_0_75%,var(--color-bg-2)_0)] bg-[length:16px_16px]">
          <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
          {!anim?.frames.length && <div className="absolute inset-0 grid place-items-center text-[12.5px] text-faint">Esta animación no tiene fotogramas. Crea una desde un spritesheet.</div>}
        </div>
        <div className="flex h-28 shrink-0 items-center gap-2 overflow-x-auto border-t border-line-soft bg-bg-2 px-3">
          {anim?.frames.map((f, i) => (
            <div
              key={i}
              draggable
              onDragStart={() => drag.start(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => edit((a) => { const from = drag.get(); if (from === null || from === i) return; const [m] = a.frames.splice(from, 1); a.frames.splice(i, 0, m!); setFrame(i); })}
              onClick={() => { setPlaying(false); setFrame(i); }}
              className={cn("group relative shrink-0 cursor-pointer rounded-md bg-surface p-1 ring-1", i === frame ? "ring-accent" : "")}
            >
              <FrameThumb root={root} f={f} />
              <div className="flex justify-between px-0.5 text-[10px] text-faint"><span>{i + 1}</span><span>×{f.duration}</span></div>
              <button title="Quitar fotograma" onClick={(e) => { e.stopPropagation(); edit((a) => { a.frames.splice(i, 1); }); setFrame(0); }} className="absolute -right-1.5 -top-1.5 hidden h-4 w-4 place-items-center rounded-full bg-bg text-muted hover:text-error group-hover:grid"><X size={9} /></button>
            </div>
          ))}
        </div>
      </div>

      <aside className="w-56 shrink-0 border-l border-line-soft p-3 text-[12px]">
        <div className="term-heading mb-2">Fotograma</div>
        {sel ? (
          <div className="flex flex-col gap-2 text-muted">
            <div className="selectable break-all text-fg-2">{sel.texture.path.replace("res://", "")}</div>
            {sel.texture.region && <div>Región: {sel.texture.region.join(", ")}</div>}
            <label className="flex items-center justify-between">Duración (×)
              <input type="number" min={0.1} step={0.5} value={sel.duration} onChange={(e) => edit(() => { sel.duration = Math.max(0.1, Number(e.target.value) || 1); })} className="h-7 w-16 rounded-md bg-bg px-1.5 text-fg focus:outline-none focus:ring-1 focus:ring-accent" />
            </label>
            <div className="text-[11px] text-faint">Arrastra los fotogramas de la línea de tiempo para reordenarlos. Guarda con ⌘S: el juego se recarga solo.</div>
          </div>
        ) : <div className="text-faint">Selecciona un fotograma.</div>}
        <div className="term-heading mb-2 mt-5">Archivo</div>
        <div className="selectable break-all text-faint">{file}</div>
      </aside>

      {sheet && (
        <SheetDialog
          root={root}
          initial={seed ?? undefined}
          onClose={() => { setSheet(false); useUi.getState().setSheetSeed(null); }}
          onDone={(name, path, regions, fps) => {
            addSheetAnimation(doc, name, path, regions, fps);
            setCur(doc.animations.findIndex((a) => a.name === name));
            setFrame(0);
            setPlaying(true);
            setDirty(true);
            setSheet(false);
            useUi.getState().setSheetSeed(null);
          }}
        />
      )}
    </div>
  );
}

/** Index of the frame being dragged in the timeline. */
function useRefDrag() {
  const r = useRef<number | null>(null);
  return useMemo(() => ({ start: (i: number) => { r.current = i; }, get: () => r.current }), []);
}
