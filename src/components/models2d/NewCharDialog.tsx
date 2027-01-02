import { FolderSearch, ImagePlus, Loader2, Plus, Search, User, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createChar, projectSources, useChars } from "../../features/models2d/models2d";
import type { Source2D, View } from "../../features/models2d/spec2d";
import { TargetGrid } from "./TargetGrid";
import { ViewToggle } from "./ViewToggle";
import { findAgent } from "../../features/agents/seed";
import { assetUrl } from "../../features/studio/assets";
import { usableEngine, useEngines } from "../../features/chat/engines";
import { useSettings } from "../../stores/settingsStore";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { EngineControls } from "../chat/EngineControls";
import { Modal } from "../ui/Modal";

const field = "w-full rounded-md bg-bg px-2.5 py-2 text-[12.5px] text-fg outline-none placeholder:text-faint focus:ring-1 focus:ring-accent/60";
const HINT = "Ej.: guerrera joven de pelo negro corto, 1,63 m, camiseta granate, falda caqui, botas altas y una katana. Estilo anime, línea limpia.";
const MODES = {
  new: ["Desde cero", "El agente dibuja los 9 ángulos. Las referencias le guían pose y anatomía."],
  modify: ["Desde un diseño 2D", "Parte de una imagen o personaje y genera el turnaround manteniendo su identidad."],
} as const;
type Mode = keyof typeof MODES;

/** Thumbnail of a project source (image or another 2D character). */
export function Thumb({ root, source, className }: { root: string; source: Source2D; className?: string }) {
  const [url, setUrl] = useState("");
  const path = source.thumb ?? source.path;
  useEffect(() => {
    let on = true;
    if (!source.image) return setUrl("");
    void assetUrl(root, path).then((u) => { if (on) setUrl(u); });
    return () => { on = false; };
  }, [root, path, source.image]);
  return url ? <img src={url} alt={source.label} loading="lazy" decoding="async" onError={() => setUrl("")} className={cn("bg-surface object-contain", className)} />
    : <span className={cn("grid place-items-center bg-surface text-accent", className)}><User size={18} /></span>;
}

const CAP = 60; // never mount hundreds of thumbnails: that froze the picker

export function Picker({ root, onBack, onPick, onUpload }: { root: string; onBack: () => void; onPick: (s: Source2D) => void; onUpload: (f: File) => void }) {
  const [items, setItems] = useState<Source2D[]>();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { void projectSources(root).then(setItems, () => setItems([])); }, [root]);
  // Debounce so typing does not re-filter/re-render on every keystroke.
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim().toLowerCase()), 180); return () => clearTimeout(t); }, [q]);
  // Memoized: the filter over (possibly thousands of) assets runs only when the settled query changes.
  const matches = useMemo(
    () => (items ?? []).filter((s) => !query || s.label.toLowerCase().includes(query) || s.path.toLowerCase().includes(query)),
    [items, query],
  );
  const shown = useMemo(() => matches.slice(0, CAP), [matches]);
  return (
    <div className="flex max-h-[70vh] flex-col p-4">
      <div className="relative mb-3 shrink-0">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar personaje, arma, enemigo, fondo…"
          className="w-full rounded-md bg-bg py-2 pl-8 pr-2.5 text-[12.5px] text-fg outline-none placeholder:text-faint focus:ring-1 focus:ring-accent/60" />
      </div>
      <label className="mb-3 flex h-16 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-line text-[12px] text-muted hover:border-accent/60 hover:text-fg">
        <ImagePlus size={16} /> Subir una imagen de tu ordenador
        <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f); }} />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!items ? <div className="grid h-24 place-items-center text-muted"><Loader2 size={16} className="animate-spin" /></div>
          : items.length === 0 ? <p className="py-8 text-center text-[12px] text-faint">No hay imágenes ni personajes en el proyecto todavía.</p>
            : matches.length === 0 ? <p className="py-8 text-center text-[12px] text-faint">Nada coincide con «{q}».</p>
              : <div className="grid grid-cols-4 gap-2">{shown.map((s) => (
                <button key={s.path} type="button" onClick={() => onPick(s)} className="overflow-hidden rounded-md bg-bg p-1 text-left hover:bg-surface-2">
                  <Thumb root={root} source={s} className="h-20 w-full rounded" />
                  <span className="mt-1 block truncate px-0.5 text-[11px] text-fg-2">{s.label}</span>
                </button>
              ))}</div>}
      </div>
      <div className="mt-3 flex shrink-0 items-center justify-between">
        <span className="text-[11px] text-faint">{items ? (matches.length > CAP ? `${CAP} de ${matches.length} · afina la búsqueda` : `${matches.length} de ${items.length}`) : ""}</span>
        <button type="button" onClick={onBack} className="h-8 rounded-md px-3 text-[12.5px] text-muted hover:text-fg">Volver</button>
      </div>
    </div>
  );
}

export function RefTile({ root, item, onAdd, onRemove }: { root: string; item?: File | Source2D; onAdd: () => void; onRemove?: () => void }) {
  const [url, setUrl] = useState("");
  const file = item instanceof File ? item : null;
  useEffect(() => {
    if (!file) return setUrl("");
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return (
    <div className="relative">
      <button type="button" onClick={onAdd} aria-label="Referencia" className="grid h-20 w-full place-items-center overflow-hidden rounded-md bg-bg text-faint hover:text-fg-2">
        {item && !(item instanceof File) ? <Thumb root={root} source={item} className="h-20 w-full" />
          : url ? <img src={url} alt="" className="h-20 w-full object-contain" />
            : <span className="flex flex-col items-center gap-1 text-[11px]"><Plus size={15} /> Añadir</span>}
      </button>
      {onRemove && <button type="button" onClick={onRemove} title="Quitar" className="absolute right-1 top-1 rounded bg-black/70 p-0.5 text-fg"><X size={11} /></button>}
    </div>
  );
}

export function NewCharDialog({ root, onClose }: { root: string; onClose: () => void }) {
  const [mode, setMode] = useState<Mode>("new");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [base, setBase] = useState<Source2D>();
  const [refs, setRefs] = useState<(File | Source2D)[]>([]);
  const [preserve, setPreserve] = useState(true);
  const [turnaround, setTurnaround] = useState(true);
  const [anims, setAnims] = useState<string[]>([]);
  const [view, setView] = useState<View>(90);
  const [picking, setPicking] = useState<"base" | "ref">();
  const run = useChars((s) => s.ai);
  const fallback = useSettings((s) => s.engine);
  useEngines((s) => s.byEngine);
  const engine = usableEngine(run.engine, fallback);
  const [busy, setBusy] = useState(false);
  const ready = !!name.trim() && (mode === "new" || !!base) && (turnaround || anims.length > 0);
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await createChar(root, { name, description, engine, efforts: run.efforts, base: mode === "modify" ? base : undefined, refs: refs.map((from) => ({ from })), preserve, turnaround, anims, view });
      onClose();
    } catch (e) {
      toast({ kind: "error", title: "No se pudo crear el personaje", detail: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  if (picking) return (
    <Modal title={picking === "base" ? "Elige el diseño 2D del que partir" : "Elige una referencia"} onClose={() => setPicking(undefined)} width={660}>
      <Picker root={root} onBack={() => setPicking(undefined)}
        onPick={(s) => { if (picking === "base") { setBase(s); if (!name.trim()) setName(`${s.label} 2D`); } else setRefs((r) => [...r, s]); setPicking(undefined); }}
        onUpload={(f) => { if (picking === "base") setBase(undefined); setRefs((r) => picking === "ref" ? [...r, f] : r); setPicking(undefined); }} />
    </Modal>
  );
  return (
    <Modal title="Nuevo personaje 2D" onClose={onClose} width={660}>
      <form className="flex flex-col gap-4 p-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Cómo crearlo">
          {(Object.keys(MODES) as Mode[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)} className={cn("rounded-md p-3 text-left", mode === k ? "bg-accent/12 ring-1 ring-accent/60" : "bg-bg hover:bg-surface-2")}>
              <span className="block text-[12.5px] font-medium text-fg">{MODES[k][0]}</span>
              <span className="mt-0.5 block text-[11.5px] leading-snug text-muted">{MODES[k][1]}</span>
            </button>
          ))}
        </div>
        {mode === "modify" && (
          <button type="button" onClick={() => setPicking("base")} className="flex items-center gap-3 rounded-md bg-bg p-2 text-left hover:bg-surface-2">
            {base ? <Thumb root={root} source={base} className="size-16 shrink-0 rounded" /> : <span className="grid size-16 shrink-0 place-items-center rounded bg-surface text-accent"><FolderSearch size={20} /></span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] text-fg">{base ? base.label : "Elegir imagen o personaje del proyecto"}</span>
              <span className="block truncate text-[11.5px] text-muted">{base ? (base.slug ? "Personaje 2D de Lemon" : base.path) : "Mantendrá su arte, rostro, ropa y colores en los 9 ángulos"}</span>
            </span>
            {base && <span className="px-2 text-[11.5px] text-muted">Cambiar</span>}
          </button>
        )}
        <label className="text-[11.5px] text-muted">Nombre
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Eva" className={cn(field, "mt-1")} />
        </label>
        <label className="text-[11.5px] text-muted">{mode === "new" ? "Descripción" : "Qué quieres cambiar (opcional)"}
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder={mode === "new" ? HINT : "Ej.: el mismo personaje pero con armadura y capa roja."} className={cn(field, "mt-1 resize-none leading-relaxed")} />
        </label>
        <div className="text-[11.5px] text-muted">¿Qué generamos? (varios a la vez)
          <div className="mt-1.5"><TargetGrid turnaround={turnaround} onTurnaround={setTurnaround} turnaroundLabel="Ángulos de giro (9 vistas)" anims={anims} onAnims={setAnims} /></div>
        </div>
        <div className="text-[11.5px] text-muted">Vista de las animaciones
          <div className="mt-1.5"><ViewToggle view={view} onView={setView} /></div>
        </div>
        <div className="text-[11.5px] text-muted">Referencias (opcional): pose, anatomía o manos
          <div className="mt-1 grid grid-cols-5 gap-2">
            {refs.map((item, i) => <RefTile key={i} root={root} item={item} onAdd={() => setPicking("ref")} onRemove={() => setRefs((r) => r.filter((x) => x !== item))} />)}
            <RefTile root={root} onAdd={() => setPicking("ref")} />
          </div>
        </div>
        <button type="button" role="switch" aria-checked={preserve} onClick={() => setPreserve((v) => !v)} className={cn("flex items-center gap-3 rounded-md p-2.5 text-left", preserve ? "bg-accent/10 ring-1 ring-accent/50" : "bg-bg hover:bg-surface-2")}>
          <span className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors", preserve ? "bg-accent" : "bg-line")}><span className={cn("absolute top-0.5 size-4 rounded-full bg-white transition-all", preserve ? "left-[18px]" : "left-0.5")} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] font-medium text-fg">Conservar estilo</span>
            <span className="block text-[11.5px] leading-snug text-muted">Fuerza al máximo calcar identidad, proporciones, paleta y línea del original. No lo rediseña ni lo adelgaza.</span>
          </span>
        </button>
        <div className="@container">
          <span className="text-[11.5px] text-muted">Lo genera</span>
          <div className="composer-bar -mx-1.5 !p-0">
            <EngineControls engine={engine} onEngine={(e) => useChars.setState((s) => ({ ai: { ...s.ai, engine: e } }))} role={findAgent("sprites").role} agentId="sprites" efforts={run.efforts}
              onEffort={(key, v) => useChars.setState((s) => ({ ai: { ...s.ai, efforts: { ...s.ai.efforts, [key]: v } } }))} />
          </div>
        </div>
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="h-8 rounded-md px-3 text-[12.5px] text-muted hover:text-fg">Cancelar</button>
          <button type="submit" disabled={!ready || busy} className="btn-primary flex h-8 items-center gap-1.5 rounded-md px-3.5 text-[12.5px] disabled:opacity-40">
            {busy && <Loader2 size={13} className="animate-spin" />}{mode === "modify" ? "Generar turnaround" : "Crear personaje"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
