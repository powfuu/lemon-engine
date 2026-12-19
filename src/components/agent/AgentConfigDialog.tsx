import { useEffect, useState } from "react";
import { Check, ChevronRight, Lock, Plus, ShieldCheck, X } from "lucide-react";
import { DEFAULT_CONFIG, PRESETS, type AgentConfig } from "../../features/agentConfig/config";
import { loadAgentConfig, saveAgentConfig } from "../../features/agentConfig/store";
import { useLibrary, projectName } from "../../features/library/libraryStore";
import { useUi } from "../../stores/uiStore";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { Modal } from "../ui/Modal";

/** Per-project assistant rules: presets, team notes and protected paths (saved in .lemon/agent.json). */
export function AgentConfigDialog() {
  const open = useUi((s) => s.agentConfigOpen);
  const root = useLibrary((s) => s.current);
  const [cfg, setCfg] = useState<AgentConfig>(DEFAULT_CONFIG);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [path, setPath] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open && root) void loadAgentConfig(root).then(setCfg); }, [open, root]);
  if (!open || !root) return null;
  const close = () => useUi.setState({ agentConfigOpen: false });
  const toggle = (id: string) => setCfg((c) => ({ ...c, presets: c.presets.includes(id) ? c.presets.filter((p) => p !== id) : [...c.presets, id] }));
  const addPath = () => {
    const p = path.trim().replace(/^\.?\/+/, "");
    if (p && !cfg.protected.includes(p)) setCfg((c) => ({ ...c, protected: [...c.protected, p] }));
    setPath("");
  };
  const save = async () => {
    setSaving(true);
    try {
      await saveAgentConfig(root, cfg);
      toast({ kind: "success", title: "Reglas del agente guardadas", detail: `${projectName(root)} · .lemon/agent.json` });
      close();
    } catch (e) {
      toast({ kind: "error", title: "No se pudieron guardar", detail: String(e) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`Agente del proyecto · ${projectName(root)}`} width={860} onClose={close}>
      <div className="flex max-h-[72vh] flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <p className="mb-4 text-[12.5px] leading-relaxed text-muted">
            Estas reglas se envían al asistente en <b className="text-fg-2">cada mensaje</b>, con la API y con Codex. Se guardan en el proyecto (<code className="font-mono text-fg-2">.lemon/agent.json</code>) para que todo el equipo use las mismas.
          </p>

          <div className="term-heading mb-2">Presets</div>
          <div className="grid grid-cols-2 gap-2">
            {PRESETS.map((p) => {
              const on = cfg.presets.includes(p.id);
              return (
                <div key={p.id} className={cn("rounded-xl p-3 transition-colors", on ? "bg-accent/10" : "bg-surface hover:bg-surface-2")}>
                  <button onClick={() => toggle(p.id)} role="switch" aria-checked={on} className="flex w-full items-start gap-2.5 text-left">
                    <span className={cn("mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded", on ? "bg-accent text-black" : "bg-surface-2")}>{on && <Check size={11} strokeWidth={3} />}</span>
                    <span className="min-w-0">
                      <span className="block text-[12.5px] font-semibold text-fg">{p.title}</span>
                      <span className="block text-[11.5px] leading-relaxed text-muted">{p.description}</span>
                    </span>
                  </button>
                  <button onClick={() => setExpanded(expanded === p.id ? null : p.id)} className="ml-6 mt-1.5 flex items-center gap-1 text-[11px] text-faint hover:text-fg-2">
                    <ChevronRight size={11} className={cn("transition-transform", expanded === p.id && "rotate-90")} /> {p.rules.length} reglas
                  </button>
                  {expanded === p.id && (
                    <ul className="ml-6 mt-1.5 flex list-disc flex-col gap-1 pl-3 text-[11.5px] leading-relaxed text-fg-2 marker:text-faint">
                      {p.rules.map((r, i) => <li key={i}>{r}</li>)}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>

          <div className="term-heading mb-2 mt-6">Notas del equipo para este proyecto</div>
          <textarea
            value={cfg.notes}
            onChange={(e) => setCfg((c) => ({ ...c, notes: e.target.value }))}
            rows={6}
            placeholder={"Ej.: Eva lleva siempre la espada a la espalda y el pelo negro corto.\nLos menús usan la fuente Cinzel y el oro #C9A45C.\nLos enemigos nunca sueltan objetos en el tutorial."}
            className="w-full resize-y rounded-xl bg-bg/60 px-3 py-2.5 text-[12.5px] leading-relaxed text-fg outline-none placeholder:text-faint focus:bg-bg"
          />

          <div className="term-heading mb-1 mt-6 flex items-center gap-1.5"><Lock size={11} /> Rutas protegidas</div>
          <p className="mb-2 text-[11.5px] text-muted">El asistente no puede modificar ni borrar archivos existentes aquí (sí crear nuevos). Si lo intenta, Lemon Engine lo revierte al terminar.</p>
          <div className="flex flex-wrap gap-1.5">
            {cfg.protected.map((p) => (
              <span key={p} className="flex items-center gap-1 rounded-lg bg-surface px-2 py-1 font-mono text-[11.5px] text-fg-2">
                {p}
                <button title="Quitar" onClick={() => setCfg((c) => ({ ...c, protected: c.protected.filter((x) => x !== p) }))} className="text-faint hover:text-error"><X size={11} /></button>
              </span>
            ))}
            <span className="flex items-center gap-1 rounded-lg bg-bg/60 px-2">
              <input value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addPath()} placeholder="scenes/ui/**" className="w-32 bg-transparent py-1 font-mono text-[11.5px] text-fg outline-none placeholder:text-faint" />
              <button title="Añadir" onClick={addPath} className="text-faint hover:text-fg"><Plus size={12} /></button>
            </span>
          </div>
        </div>
        <div className="flex items-center justify-between border-t border-line-soft px-6 py-3">
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted"><ShieldCheck size={13} className="text-success" /> {cfg.presets.length} presets activos · {cfg.protected.length} rutas protegidas</span>
          <div className="flex gap-2">
            <button onClick={() => setCfg(DEFAULT_CONFIG)} className="h-8 rounded-lg bg-surface-2/60 px-3 text-[12px] text-fg-2 hover:bg-surface-2">Restablecer</button>
            <button onClick={() => void save()} disabled={saving} className="btn-primary h-8 rounded-lg px-4 text-[12px] disabled:opacity-60">Guardar</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
