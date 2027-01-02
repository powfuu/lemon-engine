import { Loader2 } from "lucide-react";
import { useState } from "react";
import { generateMore, useChars } from "../../features/models2d/models2d";
import type { Source2D, View } from "../../features/models2d/spec2d";
import { findAgent } from "../../features/agents/seed";
import { usableEngine, useEngines } from "../../features/chat/engines";
import { useSettings } from "../../stores/settingsStore";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { EngineControls } from "../chat/EngineControls";
import { Modal } from "../ui/Modal";
import { Picker, RefTile } from "./NewCharDialog";
import { TargetGrid } from "./TargetGrid";
import { ViewToggle } from "./ViewToggle";

const field = "w-full rounded-md bg-bg px-2.5 py-2 text-[12.5px] text-fg outline-none placeholder:text-faint focus:ring-1 focus:ring-accent/60";

/** Generate more on top of an existing character: pick several animations (and/or redo the angles). */
export function GenerateDialog({ root, slug, onClose }: { root: string; slug: string; onClose: () => void }) {
  const [anims, setAnims] = useState<string[]>([]);
  const [redoAngles, setRedoAngles] = useState(false);
  const [description, setDescription] = useState("");
  const [refs, setRefs] = useState<(File | Source2D)[]>([]);
  const [preserve, setPreserve] = useState(true);
  const [view, setView] = useState<View>(90);
  const [picking, setPicking] = useState(false);
  const run = useChars((s) => s.ai);
  const fallback = useSettings((s) => s.engine);
  useEngines((s) => s.byEngine);
  const engine = usableEngine(run.engine, fallback);
  const [busy, setBusy] = useState(false);
  const ready = redoAngles || anims.length > 0;
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await generateMore(root, slug, { anims, redoAngles, description, engine, efforts: run.efforts, preserve, refs, view });
      onClose();
    } catch (e) {
      toast({ kind: "error", title: "No se pudo generar", detail: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  if (picking) return (
    <Modal title="Elige una referencia" onClose={() => setPicking(false)} width={660}>
      <Picker root={root} onBack={() => setPicking(false)} onPick={(s) => { setRefs((r) => [...r, s]); setPicking(false); }} onUpload={(f) => { setRefs((r) => [...r, f]); setPicking(false); }} />
    </Modal>
  );
  return (
    <Modal title={`Generar · ${slug}`} onClose={onClose} width={580}>
      <form className="flex flex-col gap-4 p-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="text-[11.5px] text-muted">¿Qué generamos sobre este personaje? (varios a la vez)
          <div className="mt-1.5"><TargetGrid turnaround={redoAngles} onTurnaround={setRedoAngles} turnaroundLabel="Rehacer ángulos" anims={anims} onAnims={setAnims} /></div>
        </div>
        <div className="text-[11.5px] text-muted">Vista de las animaciones
          <div className="mt-1.5"><ViewToggle view={view} onView={setView} /></div>
        </div>
        <label className="text-[11.5px] text-muted">Indicaciones (opcional)
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="Ej.: ataques de katana en 3 golpes; correr de perfil en bucle de 8 fotogramas." className={cn(field, "mt-1 resize-none leading-relaxed")} />
        </label>
        <div className="text-[11.5px] text-muted">Referencias de movimiento (opcional)
          <div className="mt-1 grid grid-cols-5 gap-2">
            {refs.map((item, i) => <RefTile key={i} root={root} item={item} onAdd={() => setPicking(true)} onRemove={() => setRefs((r) => r.filter((x) => x !== item))} />)}
            <RefTile root={root} onAdd={() => setPicking(true)} />
          </div>
        </div>
        <button type="button" role="switch" aria-checked={preserve} onClick={() => setPreserve((v) => !v)} className={cn("flex items-center gap-3 rounded-md p-2.5 text-left", preserve ? "bg-accent/10 ring-1 ring-accent/50" : "bg-bg hover:bg-surface-2")}>
          <span className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors", preserve ? "bg-accent" : "bg-line")}><span className={cn("absolute top-0.5 size-4 rounded-full bg-white transition-all", preserve ? "left-[18px]" : "left-0.5")} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] font-medium text-fg">Conservar estilo</span>
            <span className="block text-[11.5px] leading-snug text-muted">Mantiene idéntico al personaje (identidad, proporciones, paleta y línea) en todo lo generado.</span>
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
          <button type="submit" disabled={!ready || busy} className="btn-primary flex h-8 items-center gap-1.5 rounded-md px-3.5 text-[12.5px] disabled:opacity-40">{busy && <Loader2 size={13} className="animate-spin" />}Generar {anims.length + (redoAngles ? 1 : 0) || ""}</button>
        </div>
      </form>
    </Modal>
  );
}
