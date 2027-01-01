import { Clapperboard, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { assetUrl } from "../../features/studio/assets";
import { readSheet, runModel } from "../../features/models3d/models3d";
import { VIEWS, outDir, type Clip, type RefView, type SheetInfo } from "../../features/models3d/spec";
import { cn } from "../../lib/cn";
import { Select } from "../ui/Select";

const chip = (on: boolean) => cn("h-6 rounded px-2 text-[11.5px]", on ? "bg-accent/15 text-fg ring-1 ring-accent/50" : "bg-bg text-muted hover:text-fg");
const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** One animation of the sheet, played with CSS steps at its real speed. */
function Row({ url, info, index }: { url: string; info: SheetInfo; index: number }) {
  const a = info.animations[index]!;
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setFrame((f) => (f + 1) % a.frames), 1000 / Math.max(1, a.fps));
    return () => window.clearInterval(t);
  }, [a.frames, a.fps]);
  const view = 144;
  const k = view / info.size;
  return (
    <figure className="rounded-lg bg-surface p-2">
      <div style={{ width: view, height: view, backgroundImage: `url("${url}")`, backgroundSize: `${info.columns * view}px ${info.animations.length * view}px`, backgroundPosition: `${-(frame % a.frames) * info.size * k}px ${-a.row * view}px`, imageRendering: info.pixel ? "pixelated" : "auto" }} />
      <figcaption className="mt-1 flex justify-between text-[11px] text-muted"><span className="text-fg-2">{a.name}</span>{a.frames} f · {a.fps} fps</figcaption>
    </figure>
  );
}

/** Cel-shaded 2D spritesheet rendered from the model's animations. */
export function SheetPane({ root, slug, clips, busy, built }: { root: string; slug: string; clips: Clip[]; busy: boolean; built: string }) {
  const [picked, setPicked] = useState<string[]>(() => clips.map((c) => c.name));
  const [dirs, setDirs] = useState<RefView[]>(["side"]);
  const [size, setSize] = useState("128");
  const [frames, setFrames] = useState("8");
  const [pixel, setPixel] = useState(false);
  const [sheet, setSheet] = useState<{ url: string; info: SheetInfo } | null>(null);
  useEffect(() => {
    let on = true;
    void Promise.all([readSheet(root, slug), assetUrl(root, `${outDir(slug)}/sheet.png`)]).then(([info, url]) => { if (on) setSheet(info ? { info, url: `${url}&b=${Date.now()}` } : null); });
    return () => { on = false; };
  }, [root, slug, built, busy]);
  const names = useMemo(() => clips.map((c) => c.name).filter((n) => picked.includes(n)), [clips, picked]);
  const make = () => void runModel(root, slug, "sheet", [...(names.length ? ["--clips", names.join(",")] : []), "--dirs", dirs.join(","), "--size", size, "--frames", frames, ...(pixel ? ["--pixel"] : [])]);
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line-soft p-3 text-[11.5px] text-muted">
        {clips.length > 0 && <div className="flex flex-wrap items-center gap-1">Animaciones {clips.map((c) => <button key={c.name} aria-pressed={picked.includes(c.name)} onClick={() => setPicked((p) => toggle(p, c.name))} className={chip(picked.includes(c.name))}>{c.name}</button>)}</div>}
        <div className="flex items-center gap-1">Vistas {(Object.keys(VIEWS) as RefView[]).map((v) => <button key={v} aria-pressed={dirs.includes(v)} onClick={() => setDirs((d) => toggle(d, v))} className={chip(dirs.includes(v))}>{VIEWS[v]}</button>)}</div>
        <div className="flex items-center gap-1">Fotograma <Select ariaLabel="Tamaño del fotograma" value={size} onChange={setSize} options={["32", "48", "64", "96", "128", "192", "256", "384", "512"].map((v) => ({ value: v, label: `${v} px` }))} /></div>
        {clips.length > 0 && <div className="flex items-center gap-1">Por animación <Select ariaLabel="Fotogramas por animación" value={frames} onChange={setFrames} options={["4", "6", "8", "10", "12", "16", "24"].map((v) => ({ value: v, label: v }))} /></div>}
        <button aria-pressed={pixel} onClick={() => setPixel(!pixel)} className={chip(pixel)}>Pixel art</button>
        <button onClick={make} disabled={busy || (clips.length > 0 && !names.length) || !dirs.length} className="btn-primary ml-auto flex h-7 items-center gap-1.5 rounded-md px-3 text-[12px] disabled:opacity-40">{busy ? <Loader2 size={13} className="animate-spin" /> : <Clapperboard size={13} />} Generar sprites</button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {sheet ? (
          <>
            <div className="flex flex-wrap gap-2">{sheet.info.animations.map((a, i) => <Row key={`${sheet.url}${a.name}`} url={sheet.url} info={sheet.info} index={i} />)}</div>
            <img src={sheet.url} alt="Spritesheet completa" style={{ imageRendering: sheet.info.pixel ? "pixelated" : "auto" }} className="mt-3 max-w-full rounded-lg bg-surface" />
          </>
        ) : <div className="p-8 text-center text-[12.5px] text-faint">Aún no hay sprites de este modelo.</div>}
      </div>
    </div>
  );
}
