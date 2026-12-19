import { useEffect, useState } from "react";
import { Check, ChevronRight, Copy, Lock, Pencil, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import { DEFAULT_CONFIG, PRESETS, activeCustom, newRuleId, type AgentConfig, type Preset } from "../../features/agentConfig/config";
import { loadAgentConfig, saveAgentConfig } from "../../features/agentConfig/store";
import { useRuleLibrary } from "../../features/agentConfig/library";
import { useLibrary, projectName } from "../../features/library/libraryStore";
import { useUi } from "../../stores/uiStore";
import { toast } from "../../stores/toastStore";
import { confirmDialog } from "../ui/ConfirmDialog";
import { cn } from "../../lib/cn";
import { Modal } from "../ui/Modal";

const input = "w-full rounded-lg bg-bg/60 px-3 py-2 text-[12.5px] text-fg outline-none placeholder:text-faint focus:bg-bg";

/** Create / edit one rule set of the personal library. */
function RuleEditor({ initial, onSave, onCancel }: { initial: Preset; onSave: (p: Preset) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [rules, setRules] = useState(initial.rules.join("\n"));
  const list = rules.split("\n").map((r) => r.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean);
  return (
    <div className="flex flex-col gap-2.5 rounded-xl bg-surface p-4">
      <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Nombre (ej.: Diseño de Eva)" className={cn(input, "font-semibold")} />
      <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Descripción corta (para qué sirve)" className={input} />
      <textarea
        value={rules}
        onChange={(e) => setRules(e.target.value)}
        rows={8}
        placeholder={"Una regla por línea. Ej.:\nEva lleva siempre la espada a la espalda.\nEva tiene el pelo negro corto y ojos azules.\nNunca cambies su armadura plateada."}
        className={cn(input, "resize-y leading-relaxed")}
      />
      <div className="flex items-center justify-between">
        <span className="text-[11.5px] text-muted">{list.length} {list.length === 1 ? "regla" : "reglas"}</span>
        <div className="flex gap-2">
          <button onClick={onCancel} className="h-8 rounded-lg bg-surface-2/60 px-3 text-[12px] text-fg-2 hover:bg-surface-2">Cancelar</button>
          <button
            disabled={!title.trim() || !list.length}
            onClick={() => onSave({ id: initial.id, title: title.trim(), description: description.trim(), rules: list })}
            className="btn-primary h-8 rounded-lg px-4 text-[12px] disabled:opacity-50"
          >
            Guardar regla
          </button>
        </div>
      </div>
    </div>
  );
}

function RuleCard({ p, on, onToggle, actions }: { p: Preset; on: boolean; onToggle: () => void; actions: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("group rounded-xl p-3 transition-colors", on ? "bg-accent/10" : "bg-surface hover:bg-surface-2")}>
      <div className="flex items-start gap-2.5">
        <button onClick={onToggle} role="switch" aria-checked={on} aria-label={`Activar ${p.title}`} className={cn("mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded", on ? "bg-accent text-black" : "bg-surface-2")}>
          {on && <Check size={11} strokeWidth={3} />}
        </button>
        <button onClick={onToggle} className="min-w-0 flex-1 text-left">
          <span className="block text-[12.5px] font-semibold text-fg">{p.title}</span>
          {p.description && <span className="block text-[11.5px] leading-relaxed text-muted">{p.description}</span>}
        </button>
        <div className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">{actions}</div>
      </div>
      <button onClick={() => setOpen(!open)} className="ml-6 mt-1.5 flex items-center gap-1 text-[11px] text-faint hover:text-fg-2">
        <ChevronRight size={11} className={cn("transition-transform", open && "rotate-90")} /> {p.rules.length} reglas
      </button>
      {open && (
        <ul className="ml-6 mt-1.5 flex list-disc flex-col gap-1 pl-3 text-[11.5px] leading-relaxed text-fg-2 marker:text-faint">
          {p.rules.map((r, i) => <li key={i}>{r}</li>)}
        </ul>
      )}
    </div>
  );
}

const iconBtn = "grid h-6 w-6 place-items-center rounded-md text-faint hover:bg-surface-2 hover:text-fg";

/** Per-project assistant rules: built-in presets + the personal rule library, team notes and protected paths. */
export function AgentConfigDialog() {
  const open = useUi((s) => s.agentConfigOpen);
  const root = useLibrary((s) => s.current);
  const library = useRuleLibrary();
  const [cfg, setCfg] = useState<AgentConfig>(DEFAULT_CONFIG);
  const [editing, setEditing] = useState<Preset | null>(null);
  const [path, setPath] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open || !root) return;
    void loadAgentConfig(root).then((c) => {
      setCfg(c);
      // Rule sets shared through the project join the personal library.
      useRuleLibrary.getState().merge(c.custom ?? []);
    });
  }, [open, root]);
  if (!open || !root) return null;
  const close = () => { setEditing(null); useUi.setState({ agentConfigOpen: false }); };
  const toggle = (id: string) => setCfg((c) => ({ ...c, presets: c.presets.includes(id) ? c.presets.filter((p) => p !== id) : [...c.presets, id] }));
  const addPath = () => {
    const p = path.trim().replace(/^\.?\/+/, "");
    if (p && !cfg.protected.includes(p)) setCfg((c) => ({ ...c, protected: [...c.protected, p] }));
    setPath("");
  };
  const saveRule = (p: Preset) => {
    library.save(p);
    if (!cfg.presets.includes(p.id)) setCfg((c) => ({ ...c, presets: [...c.presets, p.id] })); // new rules start active here
    setEditing(null);
  };
  const removeRule = async (p: Preset) => {
    const ok = await confirmDialog({ title: "Borrar regla", message: `Se borrará «${p.title}» de tu biblioteca. Los proyectos que la tengan activa la conservan en su configuración hasta que la desactives.`, okLabel: "Borrar" });
    if (!ok) return;
    library.remove(p.id);
    setCfg((c) => ({ ...c, presets: c.presets.filter((x) => x !== p.id) }));
  };
  const save = async () => {
    setSaving(true);
    try {
      await saveAgentConfig(root, { ...cfg, custom: activeCustom(useRuleLibrary.getState().rules, cfg.presets) });
      toast({ kind: "success", title: "Reglas del agente guardadas", detail: `${projectName(root)} · .lemon/agent.json` });
      close();
    } catch (e) {
      toast({ kind: "error", title: "No se pudieron guardar", detail: String(e) });
    } finally {
      setSaving(false);
    }
  };
  const activeCount = cfg.presets.filter((id) => PRESETS.some((p) => p.id === id) || library.rules.some((r) => r.id === id)).length;

  return (
    <Modal title={`Agente del proyecto · ${projectName(root)}`} width={900} onClose={close}>
      <div className="flex max-h-[76vh] flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <p className="mb-4 text-[12.5px] leading-relaxed text-muted">
            Las reglas <b className="text-fg-2">marcadas</b> están activas en este proyecto y el asistente las recibe antes de <b className="text-fg-2">cada mensaje</b>, con la API y con Codex. Tus reglas propias quedan en tu biblioteca para usarlas en cualquier proyecto.
          </p>

          <div className="mb-2 flex items-center justify-between">
            <span className="term-heading">Mis reglas</span>
            <button onClick={() => setEditing({ id: "", title: "", description: "", rules: [] })} className="flex h-7 items-center gap-1.5 rounded-lg bg-surface-2/60 px-2.5 text-[12px] text-fg-2 hover:bg-surface-2 hover:text-fg">
              <Plus size={13} /> Nueva regla
            </button>
          </div>
          {editing && <div className="mb-3"><RuleEditor initial={editing} onCancel={() => setEditing(null)} onSave={(p) => saveRule({ ...p, id: p.id || newRuleId(p.title) })} /></div>}
          {library.rules.length === 0 && !editing ? (
            <div className="mb-2 rounded-xl bg-surface/50 px-4 py-5 text-center text-[12px] text-muted">
              Aún no tienes reglas propias. Crea una (por ejemplo «Diseño de Eva» o «Estilo de menús») o duplica un preset incluido para adaptarlo.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {library.rules.map((p) => (
                <RuleCard
                  key={p.id}
                  p={p}
                  on={cfg.presets.includes(p.id)}
                  onToggle={() => toggle(p.id)}
                  actions={<>
                    <button title="Editar" onClick={() => setEditing(p)} className={iconBtn}><Pencil size={12} /></button>
                    <button title="Borrar de mi biblioteca" onClick={() => void removeRule(p)} className={cn(iconBtn, "hover:text-error")}><Trash2 size={12} /></button>
                  </>}
                />
              ))}
            </div>
          )}

          <div className="term-heading mb-2 mt-6">Incluidas</div>
          <div className="grid grid-cols-2 gap-2">
            {PRESETS.map((p) => (
              <RuleCard
                key={p.id}
                p={p}
                on={cfg.presets.includes(p.id)}
                onToggle={() => toggle(p.id)}
                actions={<button title="Duplicar en mis reglas para editarla" onClick={() => setEditing({ ...p, id: "", title: `${p.title} (mi versión)` })} className={iconBtn}><Copy size={12} /></button>}
              />
            ))}
          </div>

          <div className="term-heading mb-2 mt-6">Notas del equipo para este proyecto</div>
          <textarea
            value={cfg.notes}
            onChange={(e) => setCfg((c) => ({ ...c, notes: e.target.value }))}
            rows={5}
            placeholder={"Contexto que el asistente debe conocer siempre en este proyecto (historia, personajes, nombres…)."}
            className={cn(input, "resize-y leading-relaxed")}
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
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted"><ShieldCheck size={13} className="text-success" /> {activeCount} reglas activas · {cfg.protected.length} rutas protegidas</span>
          <div className="flex gap-2">
            <button onClick={() => setCfg({ ...DEFAULT_CONFIG, notes: cfg.notes })} className="h-8 rounded-lg bg-surface-2/60 px-3 text-[12px] text-fg-2 hover:bg-surface-2">Restablecer</button>
            <button onClick={() => void save()} disabled={saving} className="btn-primary h-8 rounded-lg px-4 text-[12px] disabled:opacity-60">Guardar</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
