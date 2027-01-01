import { Box, FolderSearch, ImagePlus, Loader2, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createModel, useModels } from "../../features/models3d/models3d";
import { KINDS, VIEWS, isModelFile, type ModelKind, type RefView, type Source3D } from "../../features/models3d/spec";
import { findAgent } from "../../features/agents/seed";
import { usableEngine, useEngines } from "../../features/chat/engines";
import { useSettings } from "../../stores/settingsStore";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { EngineControls } from "../chat/EngineControls";
import { Modal } from "../ui/Modal";
import { AssetPicker, SourceThumb } from "./AssetPicker";

const field = "w-full rounded-md bg-bg px-2.5 py-2 text-[12.5px] text-fg outline-none placeholder:text-faint focus:ring-1 focus:ring-accent/60";
const HINT: Record<ModelKind, string> = {
  character: "Ej.: guerrera joven de pelo negro corto, 1,63 m, camiseta granate, falda caqui, botas altas y una katana. Estilo anime, seria.",
  prop: "Ej.: cofre de madera con refuerzos de hierro, cerradura dorada y la tapa entreabierta.",
  environment: "Ej.: ruinas de un templo con dos arcos, columnas rotas, escalera central y árboles secos alrededor.",
};
const MODES = { new: ["Desde cero", "La IA lo modela entero. Las referencias solo le sirven de guía."], modify: ["Modificar un asset", "Parte del propio asset y cambia solo lo que pidas. El original no se toca."] } as const;
type Mode = keyof typeof MODES;
interface Ref { view: RefView | null; from: File | Source3D }

function RefTile({ root, item, label, add, remove }: { root: string; item?: Ref; label: string; add: () => void; remove?: () => void }) {
  const [url, setUrl] = useState("");
  const file = item?.from instanceof File ? item.from : null;
  useEffect(() => {
    if (!file || isModelFile(file.name)) return setUrl("");
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return (
    <div className="relative">
      <button type="button" onClick={add} aria-label={`Referencia: ${label}`} className="grid h-20 w-full place-items-center overflow-hidden rounded-md bg-bg text-faint hover:text-fg-2">
        {item && !(item.from instanceof File) ? <SourceThumb root={root} source={item.from} className="h-20 w-full" />
          : file && isModelFile(file.name) ? <span title={file.name} className="flex w-full flex-col items-center gap-1 px-1.5 text-[11px] text-fg-2"><Box size={18} className="text-accent" /><span className="w-full truncate text-center">{file.name}</span></span>
          : url ? <img src={url} alt="" className="h-20 w-full object-contain" />
            : <span className="flex flex-col items-center gap-1 text-[11px]">{label === "Otra" ? <Plus size={15} /> : <ImagePlus size={15} />}{label}</span>}
      </button>
      {remove && <button type="button" onClick={remove} title="Quitar" className="absolute right-1 top-1 rounded bg-black/70 p-0.5 text-fg"><X size={11} /></button>}
    </div>
  );
}

export function NewModelDialog({ root, onClose }: { root: string; onClose: () => void }) {
  const [mode, setMode] = useState<Mode>("new");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ModelKind>("character");
  const [description, setDescription] = useState("");
  const [base, setBase] = useState<Source3D>();
  const [refs, setRefs] = useState<Ref[]>([]);
  /** What is being chosen in the project: the asset to modify, or the reference of a view (null = free one). */
  const [picking, setPicking] = useState<{ view: RefView | null } | "base">();
  const run = useModels((s) => s.ai);
  const fallback = useSettings((s) => s.engine);
  useEngines((s) => s.byEngine); // re-render when the connected engines are known
  const engine = usableEngine(run.engine, fallback);
  const [busy, setBusy] = useState(false);
  const fromImage = mode === "modify" && !!base?.image && !base.slug;
  const withAi = !!description.trim() || refs.length > 0 || fromImage;
  const ready = !!name.trim() && (mode === "new" || !!base);
  const addRef = (view: RefView | null, from: Ref["from"]) => { setRefs((r) => [...r.filter((x) => !view || x.view !== view), { view, from }]); setPicking(undefined); };
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await createModel(root, { name, kind, description, engine, efforts: run.efforts, base: mode === "modify" ? base : undefined, refs });
      onClose();
    } catch (e) {
      toast({ kind: "error", title: "No se pudo crear el modelo", detail: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };
  const back = () => setPicking(undefined);

  if (picking) return (
    <Modal title={picking === "base" ? "Elige el asset que quieres modificar" : `Elige la referencia${picking.view ? `: ${VIEWS[picking.view]}` : ""}`} onClose={back} width={660}>
      {picking === "base"
        ? <AssetPicker root={root} only="base" onBack={back} onPick={(s) => { setBase(s); if (!name.trim() || name === `${base?.label} modificado`) setName(`${s.label} modificado`); back(); }} />
        : <AssetPicker root={root} only="reference" views3d={!picking.view} onBack={back} onPick={(s) => addRef(picking.view, s)} onUpload={(f) => addRef(picking.view, f)} />}
    </Modal>
  );
  return (
    <Modal title="Nuevo modelo 3D" onClose={onClose} width={660}>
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
            {base ? <SourceThumb root={root} source={base} className="size-16 shrink-0" /> : <span className="grid size-16 shrink-0 place-items-center rounded bg-surface text-accent"><FolderSearch size={20} /></span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] text-fg">{base ? base.label : "Elegir asset del proyecto"}</span>
              <span className="block truncate text-[11.5px] text-muted">{base ? (base.slug ? "Modelo 3D de Lemon" : base.path) : "Modelos 3D (.glb, .gltf, .fbx, .obj, .blend) o imágenes"}</span>
            </span>
            {base && <span className="px-2 text-[11.5px] text-muted">Cambiar</span>}
          </button>
        )}
        {fromImage && <p className="-mt-2 text-[11.5px] leading-snug text-muted">La IA la convierte en un único modelo 3D completo con ese mismo diseño. Si es una lámina con varias vistas, las usa juntas.</p>}
        <div className="flex gap-3">
          <label className="flex-1 text-[11.5px] text-muted">Nombre
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Eva" className={cn(field, "mt-1")} />
          </label>
          {mode === "new" && (
            <div className="text-[11.5px] text-muted">Tipo
              <div className="mt-1 flex gap-1 rounded-md bg-bg p-1" role="radiogroup" aria-label="Tipo de modelo">
                {(Object.keys(KINDS) as ModelKind[]).map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={cn("h-7 rounded px-2.5 text-[12px]", kind === k ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>{KINDS[k]}</button>
                ))}
              </div>
            </div>
          )}
        </div>
        <label className="text-[11.5px] text-muted">{mode === "new" ? "Descripción" : "Qué quieres cambiar"}
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder={mode === "new" ? HINT[kind] : "Ej.: la misma espada con la hoja azul, empuñadura dorada y un 20 % más larga."} className={cn(field, "mt-1 resize-none leading-relaxed")} />
        </label>
        <div className="text-[11.5px] text-muted">Referencias (opcional), del proyecto o de tu ordenador. En «Otra» también valen modelos 3D (.blend, .glb, .fbx, .obj)
          <div className="mt-1 grid grid-cols-5 gap-2">
            {(Object.keys(VIEWS) as RefView[]).map((v) => {
              const item = refs.find((r) => r.view === v);
              return <RefTile key={v} root={root} item={item} label={VIEWS[v]} add={() => setPicking({ view: v })} remove={item && (() => setRefs((r) => r.filter((x) => x !== item)))} />;
            })}
            {refs.filter((r) => !r.view).map((item, i) => <RefTile key={`free${i}`} root={root} item={item} label={`Libre ${i + 1}`} add={() => setPicking({ view: null })} remove={() => setRefs((r) => r.filter((x) => x !== item))} />)}
            <RefTile root={root} label="Otra" add={() => setPicking({ view: null })} />
          </div>
        </div>
        <div className="@container">
          <span className="text-[11.5px] text-muted">Lo modela</span>
          <div className="composer-bar -mx-1.5 !p-0">
            <EngineControls engine={engine} onEngine={(e) => useModels.setState((s) => ({ ai: { ...s.ai, engine: e } }))} role={findAgent("modelado").role} agentId="modelado" efforts={run.efforts}
              onEffort={(key, v) => useModels.setState((s) => ({ ai: { ...s.ai, efforts: { ...s.ai.efforts, [key]: v } } }))} />
          </div>
        </div>
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="h-8 rounded-md px-3 text-[12.5px] text-muted hover:text-fg">Cancelar</button>
          <button type="submit" disabled={!ready || busy} className="btn-primary flex h-8 items-center gap-1.5 rounded-md px-3.5 text-[12.5px] disabled:opacity-40">
            {busy && <Loader2 size={13} className="animate-spin" />}{mode === "modify" ? (withAi ? "Modificar con IA" : "Crear copia") : withAi ? "Crear con IA" : "Crear base"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
