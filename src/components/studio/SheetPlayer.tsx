import { ChevronLeft, ChevronRight, Film, Pause, Play, Repeat } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { NEW_SPRITE_FRAMES, addSheetAnimation, parseSpriteFrames, sliceGrid, splitRows, writeSpriteFrames, type Region } from "../../features/studio/spriteFrames";
import { loadImage, useAssets } from "../../features/studio/assets";
import { fs } from "../../services/workspace";
import { useUi } from "../../stores/uiStore";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";

interface Clip { row: number; cells: Region[] }

export interface SheetInfo {
  /** Grid shown in the Columns/Rows fields (detected frames per row × rows). */
  grid: { cols: number; rows: number };
  /** Frames found by gaps, one list per row (see layoutSprites). */
  sprites: Region[][];
  /** Looks like an animation sheet (opens in the player by default). */
  isSheet: boolean;
}

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, (rows: Region[][]) => void>();
const cache = new WeakMap<HTMLImageElement, Promise<SheetInfo>>();

/** Frame layout of an image, computed in a Web Worker (cached per image). */
export function analyzeSheet(img: HTMLImageElement): Promise<SheetInfo> {
  let p = cache.get(img);
  if (!p) {
    p = createImageBitmap(img).then((bitmap) => new Promise<SheetInfo>((resolve) => {
      if (!worker) {
        worker = new Worker(new URL("../../features/studio/sheetWorker.ts", import.meta.url), { type: "module" });
        worker.onmessage = (e: MessageEvent<{ id: number; rows: Region[][] }>) => { pending.get(e.data.id)?.(e.data.rows); pending.delete(e.data.id); };
      }
      const id = ++seq;
      pending.set(id, (rows) => {
        const isSheet = (rows.length >= 2 && rows.every((r) => r.length >= 2)) || rows.some((r) => r.length >= 4);
        resolve({ grid: { cols: Math.max(1, ...rows.map((r) => r.length)), rows: Math.max(1, rows.length) }, sprites: rows, isSheet });
      });
      worker.postMessage({ id, bitmap }, [bitmap]);
    }));
    cache.set(img, p);
  }
  return p;
}

/** Checker for fully transparent cells (manual grids only; reads pixels once, lazily). */
function emptyChecker(img: HTMLImageElement): (r: Region) => boolean {
  let d: Uint8ClampedArray | null = null;
  const w = img.naturalWidth;
  return ([x0, y0, cw, ch]) => {
    if (!d) {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      d = ctx.getImageData(0, 0, w, img.naturalHeight).data;
    }
    for (let y = y0; y < y0 + ch; y += 2) for (let x = x0; x < x0 + cw; x += 2) if (d[(y * w + x) * 4 + 3]! > 8) return false;
    return true;
  };
}

/** Draws one cell centred and fitted in a canvas. */
function paint(c: HTMLCanvasElement, img: HTMLImageElement, r: Region, pad: number) {
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.imageSmoothingEnabled = r[2] >= 128;
  ctx.imageSmoothingQuality = "high";
  let s = Math.min((c.width - pad) / r[2], (c.height - pad) / r[3]);
  // Pixel art stays sharp: whole-number scale.
  if (r[2] < 128 && s >= 1) s = Math.floor(s);
  const dw = r[2] * s;
  const dh = r[3] * s;
  ctx.drawImage(img, r[0], r[1], r[2], r[3], (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
}

function CellThumb({ img, r, size = 48 }: { img: HTMLImageElement; r: Region; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) paint(ref.current, img, r, 4); }, [img, r]);
  return <canvas ref={ref} width={size * 2} height={size * 2} style={{ width: size, height: size }} />;
}

const field = "h-7 w-14 rounded-md bg-bg px-2 text-[12px] text-fg focus:outline-none focus:ring-1 focus:ring-accent/60";
const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_|_$/g, "") || "anim";

/** Plays a spritesheet: every row is its own animation (or the whole sheet as one), ready to export to Godot. */
export function SheetPlayer({ root, file }: { root: string; file: string }) {
  const [img, setImg] = useState<HTMLImageElement>();
  const [info, setInfo] = useState<SheetInfo>();
  const [grid, setGrid] = useState({ cols: 1, rows: 1 });
  /** The user typed columns/rows: slice by that grid instead of the detected figures. */
  const [manual, setManual] = useState(false);
  const [byRow, setByRow] = useState(true);
  const [fps, setFps] = useState(10);
  const [loop, setLoop] = useState(true);
  const [playing, setPlaying] = useState(true);
  const [sel, setSel] = useState(0);
  const [frame, setFrame] = useState(0);
  const [names, setNames] = useState<Record<number, string>>({});
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void loadImage(root, file).then(async (i) => {
      if (!live) return;
      setImg(i);
      const a = await analyzeSheet(i);
      if (live) { setInfo(a); setGrid(a.grid); }
    }, () => undefined);
    return () => { live = false; };
  }, [root, file]);

  const isEmpty = useMemo(() => (img ? emptyChecker(img) : undefined), [img]);
  const clips: Clip[] = useMemo(() => {
    if (!img || !isEmpty || !info) return [];
    const auto = !manual;
    const cells = sliceGrid({ w: img.naturalWidth, h: img.naturalHeight }, grid);
    const rowsOf = auto ? (info.sprites.length ? info.sprites : [[[0, 0, img.naturalWidth, img.naturalHeight] as Region]]) : splitRows(cells, grid.cols);
    const groups = byRow ? rowsOf : [rowsOf.flat()];
    return groups
      .map((g, row) => {
        let n = g.length;
        while (n > 0 && isEmpty(g[n - 1]!)) n--;
        return { row, cells: g.slice(0, n) };
      })
      .filter((c) => c.cells.length);
  }, [img, isEmpty, info, manual, grid, byRow]);

  const clip = clips[Math.min(sel, clips.length - 1)];
  const nameOf = (c: Clip) => names[c.row] ?? (byRow ? `fila_${c.row + 1}` : slug(file.split("/").pop()!.replace(/\.[^.]+$/, "")));
  const cur = clip ? Math.min(frame, clip.cells.length - 1) : 0;

  useEffect(() => { setFrame(0); }, [sel, grid, byRow]);
  // Playback on requestAnimationFrame with a time accumulator: exact FPS, no drift, synced to the display.
  const shown = useRef(-1);
  const draw = (i: number) => {
    const c = canvas.current;
    const w = wrap.current;
    const r = clip?.cells[i];
    if (!c || !w || !img || !r) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(w.clientWidth * dpr);
    const H = Math.round(w.clientHeight * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; shown.current = -1; }
    if (shown.current === i) return;
    shown.current = i;
    paint(c, img, r, 48 * dpr);
  };
  useEffect(() => { shown.current = -1; draw(cur); });
  useEffect(() => {
    const w = wrap.current;
    if (!w) return;
    const onResize = () => {
      if (document.documentElement.classList.contains("is-resizing")) return;
      shown.current = -1;
      draw(frameRef.current);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(w);
    window.addEventListener("lemon-split-end", onResize);
    return () => { ro.disconnect(); window.removeEventListener("lemon-split-end", onResize); };
  });
  const frameRef = useRef(0);
  frameRef.current = cur;
  useEffect(() => {
    if (!playing || !clip || clip.cells.length < 2) return;
    const step = 1000 / Math.max(1, fps);
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let f = frameRef.current;
    const tick = (now: number) => {
      acc += Math.min(now - last, 250);
      last = now;
      let changed = false;
      while (acc >= step) {
        acc -= step;
        if (f + 1 < clip.cells.length) f++;
        else if (loop) f = 0;
        else { setPlaying(false); break; }
        changed = true;
      }
      if (changed) { draw(f); frameRef.current = f; setFrame(f); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, fps, loop, clip]);

  // Keyboard: space play/pause, ←/→ frame, ↑/↓ animation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "INPUT") return;
      if (e.key === " ") { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === "ArrowRight") { setPlaying(false); setFrame((f) => (clip ? (f + 1) % clip.cells.length : 0)); }
      else if (e.key === "ArrowLeft") { setPlaying(false); setFrame((f) => (clip ? (f - 1 + clip.cells.length) % clip.cells.length : 0)); }
      else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(clips.length - 1, s + 1)); setPlaying(true); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); setPlaying(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clip, clips.length]);

  const save = async () => {
    const target = file.replace(/\.[^.]+$/, "_frames.tres");
    try {
      const base = await fs.read({ game: root, studio: null }, target).then((r) => r.text, () => NEW_SPRITE_FRAMES);
      const doc = parseSpriteFrames(base);
      if (base === NEW_SPRITE_FRAMES) doc.animations = [];
      for (const c of clips) {
        const a = addSheetAnimation(doc, slug(nameOf(c)), `res://${file}`, c.cells, fps);
        a.loop = loop;
      }
      await fs.write({ game: root, studio: null }, target, writeSpriteFrames(base, doc));
      void useAssets.getState().load(root);
      useUi.getState().openDoc({ kind: "file", path: target });
      toast({ kind: "success", title: `${clips.length} animaciones creadas`, detail: `${target} · úsalo en un AnimatedSprite2D y llama a play("${slug(nameOf(clips[0]!))}")` });
    } catch (e) {
      toast({ kind: "error", title: "No se pudieron crear las animaciones", detail: String(e) });
    }
  };

  const num = (label: string, v: number, set: (n: number) => void) => (
    <label className="flex items-center gap-1.5 text-muted">{label}<input type="number" min={1} value={v} onChange={(e) => set(Math.max(1, Number(e.target.value) || 1))} className={field} /></label>
  );
  const step = (d: number) => { setPlaying(false); setFrame((f) => (clip ? (f + d + clip.cells.length) % clip.cells.length : 0)); };

  return (
    <div className="absolute inset-0 flex">
      {/* Animation list: one entry per sheet row. */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-line-soft">
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-line-soft px-3">
          <span className="term-heading">Animaciones ({clips.length})</span>
          <div role="radiogroup" aria-label="Separar" className="flex rounded-md bg-bg p-0.5 text-[11px]">
            {([[true, "Por filas"], [false, "Hoja"]] as const).map(([v, l]) => (
              <button key={l} role="radio" aria-checked={byRow === v} onClick={() => { setByRow(v); setSel(0); }} className={cn("rounded px-2 py-0.5", byRow === v ? "bg-surface-2 text-fg" : "text-muted hover:text-fg-2")}>{l}</button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {img && clips.map((c, i) => (
            <div key={c.row} onClick={() => { setSel(i); setPlaying(true); }} className={cn("mb-1 flex cursor-pointer items-center gap-2.5 rounded-md p-1.5", i === sel ? "bg-accent/15 ring-1 ring-accent/60" : "hover:bg-surface")}>
              <div className="shrink-0 rounded bg-bg-2"><CellThumb img={img} r={c.cells[0]!} /></div>
              <div className="min-w-0 flex-1">
                <input
                  value={nameOf(c)}
                  onChange={(e) => setNames({ ...names, [c.row]: e.target.value })}
                  onClick={(e) => e.stopPropagation()}
                  onFocus={() => setSel(i)}
                  aria-label={`Nombre de la animación ${i + 1}`}
                  className="w-full rounded bg-transparent px-1 py-0.5 text-[12.5px] font-medium text-fg outline-none focus:bg-bg focus:ring-1 focus:ring-accent"
                />
                <div className="px-1 text-[11px] text-faint">{c.cells.length} fotogramas · {(c.cells.length / fps).toFixed(1)} s</div>
              </div>
              {i === sel && playing && <span className="mr-1 h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent" />}
            </div>
          ))}
        </div>
        <div className="border-t border-line-soft p-2 text-[11px] text-faint">↑ ↓ cambia de animación · Espacio reproduce · ← → fotograma</div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="no-scrollbar flex h-10 shrink-0 items-center gap-2 overflow-x-auto whitespace-nowrap border-b border-line-soft px-3 text-[12px] [&>*]:shrink-0">
          <button title="Anterior (←)" onClick={() => step(-1)} className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><ChevronLeft size={14} /></button>
          <button title={playing ? "Pausar (Espacio)" : "Reproducir (Espacio)"} onClick={() => setPlaying(!playing)} className="grid h-7 w-7 place-items-center rounded-md bg-surface-2 text-fg">{playing ? <Pause size={14} /> : <Play size={14} />}</button>
          <button title="Siguiente (→)" onClick={() => step(1)} className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><ChevronRight size={14} /></button>
          <span className="w-14 text-center text-muted">{clip ? `${cur + 1} / ${clip.cells.length}` : "—"}</span>
          <button title="Bucle" onClick={() => setLoop(!loop)} className={cn("flex h-7 items-center gap-1 rounded-md px-2", loop ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2")}><Repeat size={13} /> Bucle</button>
          <div className="mx-1 h-4 w-px bg-line" />
          {num("FPS", fps, setFps)}
          {num("Cols", grid.cols, (cols) => { setManual(true); setGrid({ ...grid, cols }); })}
          {num("Filas", grid.rows, (rows) => { setManual(true); setGrid({ ...grid, rows }); })}
          {manual && <button onClick={() => { setManual(false); if (info) setGrid(info.grid); }} className="h-7 rounded-md px-2 text-accent hover:bg-surface-2">Auto</button>}
          <div className="flex-1" />
          {clip?.cells[0] && <span className="hidden text-faint 2xl:inline">{manual ? "Rejilla manual · " : info?.isSheet ? "Fotogramas detectados · " : "Imagen única · "}{clip.cells[0][2]}×{clip.cells[0][3]} px</span>}
          <button onClick={() => void save()} disabled={!clips.length} className="flex h-7 items-center gap-1.5 rounded-md btn-primary px-3 disabled:opacity-50"><Film size={13} /> Exportar</button>
        </div>
        <div ref={wrap} className="relative min-h-0 flex-1 bg-[conic-gradient(var(--color-surface)_25%,var(--color-bg-2)_0_50%,var(--color-surface)_0_75%,var(--color-bg-2)_0)] bg-[length:16px_16px]">
          <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
          {clip && <div className="absolute left-3 top-3 rounded-md bg-bg/80 px-2 py-1 text-[12px] font-medium text-fg">{nameOf(clip)}</div>}
        </div>
        {/* Timeline of the selected animation. */}
        <div className="flex h-[84px] shrink-0 items-center gap-1.5 overflow-x-auto border-t border-line-soft bg-bg-2 px-3">
          {img && clip?.cells.map((r, i) => (
            <button key={i} onClick={() => { setPlaying(false); setFrame(i); }} className={cn("relative shrink-0 rounded-md bg-surface p-0.5 ring-1", i === cur ? "ring-accent" : "")}>
              <CellThumb img={img} r={r} size={56} />
              <span className="absolute bottom-0.5 left-1 text-[9.5px] text-faint">{i + 1}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
