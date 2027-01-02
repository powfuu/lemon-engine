import { Loader2 } from "lucide-react";
import { useState } from "react";
import { modifySet, useChars } from "../../features/models2d/models2d";
import type { Source2D, View } from "../../features/models2d/spec2d";
import { findAgent } from "../../features/agents/seed";
import { usableEngine, useEngines } from "../../features/chat/engines";
import { useSettings } from "../../stores/settingsStore";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { EngineControls } from "../chat/EngineControls";
import { Modal } from "../ui/Modal";
import { Picker, RefTile } from "./NewCharDialog";
import { ViewToggle } from "./ViewToggle";

const field = "w-full rounded-md bg-bg px-2.5 py-2 text-[12.5px] text-fg outline-none placeholder:text-faint focus:ring-1 focus:ring-accent/60";

/** Modify the currently selected set (the turnaround or one animation): the agent gets the full
 *  reference of what's there and applies only the change you write. */
export function ModifyDialog({ root, slug, set, onClose }: { root: string; slug: string; set: string; onClose: () => void }) {
  const label = set === "apose" ? "los 9 ángulos (turnaround)" : `la animación «${set}»`;
  const [description, setDescription] = useState("");
  const [refs, setRefs] = useState<(File | Source2D)[]>([]);
  const [view, setView] = useState<View>(90);
  const [picking, setPicking] = useState(false);
  const run = useChars((s) => s.ai);
  const fallback = useSettings((s) => s.engine);
  useEngines((s) => s.byEngine);
  const engine = usableEngine(run.engine, fallback);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!description.trim() || busy) return;
    setBusy(true);
    try {
      await modifySet(root, slug, set, { description, engine, efforts: run.efforts, refs, view });
      onClose();
    } catch (e) {
      toast({ kind: "error", title: "No se pudo modificar", detail: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  if (picking) return (
    <Modal title="Elige una referencia" onClose={() => setPicking(false)} width={660}>
      <Picker root={root} onBack={() => setPicking(false)} onPick={(s) => { setRefs((r) => [...r, s]); setPicking(false); }} onUpload={(f) => { setRefs((r) => [...r, f]); setPicking(false); }} />
    </Modal>
  );
  return (
    <Modal title={`Modificar · ${slug}`} onClose={onClose} width={560}>
      <form className="flex flex-col gap-4 p-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="text-[12px] leading-relaxed text-muted">El agente parte de <span className="text-fg-2">{label}</span> tal como está ahora (lo usa de referencia) y aplica <span className="text-fg-2">solo el cambio que escribas</span>, manteniendo identidad, estilo, proporciones y tamaño.</p>
        <label className="text-[11.5px] text-muted">Qué cambiar
          <textarea autoFocus value={description} onChange={(e) => setDescription(e.target.value)} rows={4} placeholder={set === "apose" ? "Ej.: dale una capa roja y cuernos más largos, manteniendo todo lo demás." : "Ej.: que el golpe cargue más el brazo hacia atrás y el impacto sea más seco."} className={cn(field, "mt-1 resize-none leading-relaxed")} />
        </label>
        {set !== "apose" && (
          <div className="text-[11.5px] text-muted">Vista de la animación
            <div className="mt-1.5"><ViewToggle view={view} onView={setView} /></div>
          </div>
        )}
        <div className="text-[11.5px] text-muted">Referencias (opcional)
          <div className="mt-1 grid grid-cols-5 gap-2">
            {refs.map((item, i) => <RefTile key={i} root={root} item={item} onAdd={() => setPicking(true)} onRemove={() => setRefs((r) => r.filter((x) => x !== item))} />)}
            <RefTile root={root} onAdd={() => setPicking(true)} />
          </div>
        </div>
        <div className="@container">
          <span className="text-[11.5px] text-muted">Lo modifica</span>
          <div className="composer-bar -mx-1.5 !p-0">
            <EngineControls engine={engine} onEngine={(e) => useChars.setState((s) => ({ ai: { ...s.ai, engine: e } }))} role={findAgent("sprites").role} agentId="sprites" efforts={run.efforts}
              onEffort={(key, v) => useChars.setState((s) => ({ ai: { ...s.ai, efforts: { ...s.ai.efforts, [key]: v } } }))} />
          </div>
        </div>
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="h-8 rounded-md px-3 text-[12.5px] text-muted hover:text-fg">Cancelar</button>
          <button type="submit" disabled={!description.trim() || busy} className="btn-primary flex h-8 items-center gap-1.5 rounded-md px-3.5 text-[12.5px] disabled:opacity-40">{busy && <Loader2 size={13} className="animate-spin" />}Aplicar cambio</button>
        </div>
      </form>
    </Modal>
  );
}
