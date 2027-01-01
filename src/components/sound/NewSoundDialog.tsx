import { FileAudio, Loader2, Music, X } from "lucide-react";
import { useState } from "react";
import { createSound, useSounds } from "../../features/sound/sound";
import { findAgent } from "../../features/agents/seed";
import { usableEngine, useEngines } from "../../features/chat/engines";
import { useSettings } from "../../stores/settingsStore";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { EngineControls } from "../chat/EngineControls";
import { Modal } from "../ui/Modal";

const field = "w-full rounded-md bg-bg px-2.5 py-2 text-[12.5px] text-fg outline-none placeholder:text-faint focus:ring-1 focus:ring-accent/60";
const HINT = "Ej.: tema del menú, 8-bit alegre, ~90 BPM, melodía pegadiza en bucle. Intro de 2 s y cuerpo que repite sin corte.";

export function NewSoundDialog({ root, onClose }: { root: string; onClose: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [refs, setRefs] = useState<File[]>([]);
  const run = useSounds((s) => s.ai);
  const fallback = useSettings((s) => s.engine);
  useEngines((s) => s.byEngine);
  const engine = usableEngine(run.engine, fallback);
  const [busy, setBusy] = useState(false);
  const ready = !!name.trim();

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await createSound(root, { name, description, engine, efforts: run.efforts, refs });
      onClose();
    } catch (e) {
      toast({ kind: "error", title: "No se pudo crear el sonido", detail: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  return (
    <Modal title="Nuevo sonido" onClose={onClose} width={560}>
      <form className="flex flex-col gap-4 p-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="text-[11.5px] text-muted">Nombre
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Música del menú" className={cn(field, "mt-1")} />
        </label>
        <label className="text-[11.5px] text-muted">Descripción
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder={HINT} className={cn(field, "mt-1 resize-none leading-relaxed")} />
        </label>
        <div className="text-[11.5px] text-muted">Referencia de sonido (opcional): un audio que guíe el estilo
          <div className="mt-1 flex flex-col gap-1.5">
            {refs.map((f, i) => (
              <div key={i} className="flex items-center gap-2 rounded-md bg-bg px-2.5 py-1.5 text-[12px] text-fg">
                <Music size={13} className="shrink-0 text-accent" />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <button type="button" onClick={() => setRefs((r) => r.filter((x) => x !== f))} title="Quitar" className="shrink-0 rounded p-0.5 text-muted hover:text-fg"><X size={12} /></button>
              </div>
            ))}
            <label className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-line text-[12px] text-muted hover:border-accent/60 hover:text-fg">
              <FileAudio size={15} /> Añadir audio de referencia
              <input type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac" multiple className="hidden"
                onChange={(e) => { const fs = Array.from(e.target.files ?? []); if (fs.length) setRefs((r) => [...r, ...fs]); e.target.value = ""; }} />
            </label>
          </div>
        </div>
        <div className="@container">
          <span className="text-[11.5px] text-muted">Lo genera</span>
          <div className="composer-bar -mx-1.5 !p-0">
            <EngineControls engine={engine} onEngine={(e) => useSounds.setState((s) => ({ ai: { ...s.ai, engine: e } }))} role={findAgent("sonidos").role} agentId="sonidos" efforts={run.efforts}
              onEffort={(key, v) => useSounds.setState((s) => ({ ai: { ...s.ai, efforts: { ...s.ai.efforts, [key]: v } } }))} />
          </div>
        </div>
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="h-8 rounded-md px-3 text-[12.5px] text-muted hover:text-fg">Cancelar</button>
          <button type="submit" disabled={!ready || busy} className="btn-primary flex h-8 items-center gap-1.5 rounded-md px-3.5 text-[12.5px] disabled:opacity-40">
            {busy && <Loader2 size={13} className="animate-spin" />}Crear sonido
          </button>
        </div>
      </form>
    </Modal>
  );
}
