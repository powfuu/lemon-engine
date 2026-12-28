import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Bot, Check, CircleDashed, Loader2, Pause, Play, Plus, RotateCcw, Square, Trash2, X, Workflow } from "lucide-react";
import { ROLES, defaultNodes, newWave, useDrive, waveStatusLabel, type NodeStatus, type Wave, type WaveStatus } from "../../features/drive/drive";
import { useChats } from "../../features/chat/chatStore";
import { ChatView, RichText } from "../chat/ChatView";
import { uid } from "../../lib/id";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";

const input = "w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-[12.5px] text-fg outline-none placeholder:text-faint focus:border-accent/60";
const label = "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted";

const statusTone: Record<WaveStatus, string> = {
  draft: "bg-surface-2 text-muted",
  queued: "bg-warning/15 text-warning",
  running: "bg-accent/15 text-accent",
  done: "bg-success/15 text-success",
  failed: "bg-error/15 text-error",
  stopped: "bg-surface-2 text-fg-2",
};

function NodeIcon({ s }: { s: NodeStatus }) {
  if (s === "running") return <Loader2 size={13} className="animate-spin text-accent" />;
  if (s === "done") return <Check size={13} className="text-success" />;
  if (s === "failed") return <X size={13} className="text-error" />;
  if (s === "stopped") return <Pause size={12} className="text-fg-2" />;
  return <CircleDashed size={12} className="text-faint" />;
}

const dur = (a?: number, b?: number) => {
  if (!a) return "";
  const s = Math.max(0, Math.round(((b ?? Date.now()) - a) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

/** Re-renders every second while something runs, so durations tick. */
function useTick(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => set((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [on]);
}

export function DriveView({ root }: { root: string }) {
  const waves = useDrive((s) => s.waves);
  const selectedId = useDrive((s) => s.selected[root]);
  const list = useMemo(() => Object.values(waves).filter((w) => w.projectId === root).sort((a, b) => b.createdAt - a.createdAt), [waves, root]);
  const selected = (selectedId && waves[selectedId]?.projectId === root ? waves[selectedId] : undefined) ?? list[0];
  const create = () => {
    const w = newWave(root);
    useDrive.getState().save(w);
    useDrive.getState().select(root, w.id);
  };
  return (
    <div data-resize-hold className="absolute inset-0 flex min-h-0">
      <aside className="flex w-64 shrink-0 flex-col border-r border-line bg-bg-2">
        <div className="flex h-10 items-center gap-2 border-b border-line px-3">
          <Workflow size={14} className="text-accent" />
          <span className="text-[12.5px] font-semibold text-fg">Motor Drive AI</span>
          <div className="flex-1" />
          <button onClick={create} title="Nueva oleada" className="flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-[11.5px] font-semibold text-black hover:opacity-90"><Plus size={12} /> Oleada</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {list.length === 0 && <div className="px-3 py-6 text-center text-[12px] leading-relaxed text-faint">Crea una oleada: un objetivo detallado que la IA ejecuta sola en segundo plano, con pruebas, vídeos e informe.</div>}
          {list.map((w) => (
            <button key={w.id} onClick={() => useDrive.getState().select(root, w.id)} className={cn("flex w-full flex-col gap-1 px-3 py-2 text-left", selected?.id === w.id ? "bg-accent/12" : "hover:bg-surface-2")}>
              <span className="truncate text-[12.5px] text-fg">{w.title || "Oleada sin título"}</span>
              <span className="flex items-center gap-1.5 text-[11px] text-faint">
                <span className={cn("rounded px-1.5 py-px font-medium", statusTone[w.status])}>{waveStatusLabel[w.status]}</span>
                {w.status === "running" && <span>fase {w.nodes.findIndex((n) => n.status === "running") + 1}/{w.nodes.length}</span>}
              </span>
            </button>
          ))}
        </div>
      </aside>
      <section className="relative min-w-0 flex-1">
        {selected ? <WaveDetail key={selected.id} w={selected} /> : (
          <div className="grid h-full place-items-center p-8 text-center">
            <div className="max-w-md">
              <Bot size={26} className="mx-auto mb-3 text-accent" />
              <div className="text-[15px] font-semibold text-fg">La IA como worker</div>
              <p className="mt-2 text-[12.5px] leading-relaxed text-muted">Define una oleada (por ejemplo: «coloca estratégicamente los cofres del mundo abierto»). La IA que tengas elegida en el chat la ejecuta aparte, en segundo plano: analiza el entorno, implementa, escribe y pasa pruebas, graba vídeo e imágenes y te deja un informe. Tu chat sigue libre.</p>
              <button onClick={create} className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-[12.5px] font-semibold text-black"><Plus size={13} /> Nueva oleada</button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function WaveDetail({ w }: { w: Wave }) {
  const [editing, setEditing] = useState(w.status === "draft");
  const [tab, setTab] = useState<"log" | "report">(w.report ? "report" : "log");
  const live = w.status === "running" || w.status === "queued";
  useTick(live);
  const thread = useChats((s) => (w.threadId ? s.threads[w.threadId] : undefined));
  if (editing && !live) return <WaveForm w={w} onDone={() => setEditing(false)} />;
  const done = w.nodes.filter((n) => n.status === "done").length;
  const canRun = !live && !!(w.objective.trim() || w.title.trim()) && w.nodes.length > 0;
  const resumable = w.status === "stopped" || w.status === "failed";
  return (
    <div className="absolute inset-0 flex min-h-0 flex-col">
      <header className="border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[14.5px] font-semibold text-fg">{w.title || "Oleada sin título"}</span>
          <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", statusTone[w.status])}>{waveStatusLabel[w.status]}</span>
          {live ? (
            <button onClick={() => useDrive.getState().stop(w.id)} className="flex items-center gap-1 rounded-md bg-error/15 px-2 py-1 text-[11.5px] text-error hover:bg-error/25"><Square size={11} /> Detener</button>
          ) : (
            <>
              <button onClick={() => setEditing(true)} className="rounded-md px-2 py-1 text-[11.5px] text-fg-2 hover:bg-surface-2">Editar</button>
              {resumable && <button disabled={!canRun} onClick={() => useDrive.getState().run(w.id)} className="flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1 text-[11.5px] text-fg hover:bg-line"><Play size={11} /> Reanudar</button>}
              <button disabled={!canRun} onClick={() => { if (resumable) useDrive.getState().save({ ...w, status: "done" }); useDrive.getState().run(w.id); }} className="flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-[11.5px] font-semibold text-black disabled:opacity-40">
                {w.status === "draft" ? <><Play size={11} /> Ejecutar oleada</> : <><RotateCcw size={11} /> Ejecutar de nuevo</>}
              </button>
            </>
          )}
        </div>
        <p className="mt-1 line-clamp-2 text-[12px] text-muted">{w.objective}</p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {w.nodes.map((n, i) => (
            <div key={n.id} className={cn("flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11.5px]", n.status === "running" ? "border-accent/50 bg-accent/10 text-fg" : "border-line text-fg-2")} title={n.instructions}>
              <NodeIcon s={n.status} />
              <span>{i + 1}. {n.title}</span>
              {n.startedAt && <span className="text-faint">{dur(n.startedAt, n.endedAt)}</span>}
              {(n.attempts ?? 1) > 1 && <span className="text-warning" title="Se reintentó tras un fallo">×{n.attempts}</span>}
            </div>
          ))}
        </div>
        <div className="mt-2 flex items-center gap-3 text-[11px] text-faint">
          <span>{done}/{w.nodes.length} fases</span>
          {w.startedAt && <span>{live ? "en marcha" : "duró"} {dur(w.startedAt, w.endedAt)}</span>}
          {w.status === "queued" && <span className="text-warning">Esperando a que termine otra oleada de este proyecto</span>}
        </div>
      </header>
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-3">
        {(["log", "report"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cn("rounded-md px-2.5 py-1 text-[12px]", tab === t ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>
            {t === "log" ? "Registro en vivo" : "Informe"}
          </button>
        ))}
        <span className="ml-2 text-[11px] text-faint">Comandos, pruebas, vídeos e imágenes del worker</span>
      </div>
      <div className="relative min-h-0 flex-1">
        {tab === "log" ? (
          thread ? <div className="absolute inset-0"><ChatView id={thread.id} readOnly /></div> : <div className="p-6 text-[12.5px] text-faint">Aún no ha empezado. Pulsa «Ejecutar oleada».</div>
        ) : (
          <div className="absolute inset-0 overflow-y-auto px-5 py-4">
            {w.report ? <div className="mx-auto max-w-3xl text-[13.5px] leading-[1.7] text-fg/90"><RichText text={w.report} root={w.projectId} /></div> : <div className="text-[12.5px] text-faint">{live ? "El informe aparecerá al terminar la última fase." : "Sin informe todavía."}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

function WaveForm({ w, onDone }: { w: Wave; onDone: () => void }) {
  const [d, setD] = useState<Wave>(w);
  const save = useDrive((s) => s.save);
  // Autosave: nothing written is lost if the tab closes.
  useEffect(() => { const t = window.setTimeout(() => save(d), 300); return () => window.clearTimeout(t); }, [d, save]);
  const set = (p: Partial<Wave>) => setD((x) => ({ ...x, ...p }));
  const setNode = (id: string, p: Partial<Wave["nodes"][number]>) => set({ nodes: d.nodes.map((n) => (n.id === id ? { ...n, ...p } : n)) });
  const move = (i: number, by: number) => {
    const nodes = [...d.nodes];
    const j = i + by;
    if (j < 0 || j >= nodes.length) return;
    [nodes[i], nodes[j]] = [nodes[j]!, nodes[i]!];
    set({ nodes });
  };
  const ready = !!d.title.trim() && !!d.objective.trim() && d.nodes.length > 0;
  const remove = async () => {
    if (await confirmDialog({ title: "Borrar oleada", message: `Se borrará «${d.title || "Oleada sin título"}».`, okLabel: "Borrar" })) useDrive.getState().remove(d.id);
  };
  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-5 py-5">
        <div className="flex items-center gap-2">
          <span className="text-[14.5px] font-semibold text-fg">{w.status === "draft" ? "Nueva oleada" : "Editar oleada"}</span>
          <div className="flex-1" />
          <button onClick={() => void remove()} title="Borrar" className="rounded-md p-1.5 text-muted hover:bg-error/15 hover:text-error"><Trash2 size={14} /></button>
          {w.status !== "draft" && <button onClick={() => { save(d); onDone(); }} className="rounded-md px-2 py-1 text-[12px] text-fg-2 hover:bg-surface-2">Hecho</button>}
          <button disabled={!ready} onClick={() => { save(d); useDrive.getState().run(d.id); onDone(); }} className="flex items-center gap-1 rounded-md bg-accent px-3 py-1.5 text-[12px] font-semibold text-black disabled:opacity-40"><Play size={12} /> Ejecutar oleada</button>
        </div>
        <div>
          <label className={label}>Título</label>
          <input autoFocus value={d.title} onChange={(e) => set({ title: e.target.value })} placeholder="Colocar los cofres del mundo abierto" className={input} />
        </div>
        <div>
          <label className={label}>Objetivo</label>
          <textarea value={d.objective} onChange={(e) => set({ objective: e.target.value })} rows={2} placeholder="Colocar estratégicamente los cofres del mundo abierto para recompensar la exploración." className={input} />
        </div>
        <div>
          <label className={label}>Detalles del objetivo</label>
          <textarea value={d.details} onChange={(e) => set({ details: e.target.value })} rows={6} placeholder={"Cuantos más detalles, menos errores. Por ejemplo:\n- 12 cofres en total: 8 normales, 3 raros, 1 legendario.\n- Escena del mundo: scenes/world/overworld.tscn; escena del cofre: scenes/props/chest.tscn.\n- Los raros, detrás de retos opcionales (salto difícil, zona con enemigos).\n- Nunca en el camino principal ni a menos de 20 m entre sí."} className={cn(input, "font-mono text-[12px]")} />
        </div>
        <div>
          <label className={label}>Roles del worker</label>
          <div className="flex flex-wrap gap-1.5">
            {ROLES.map((r) => {
              const on = d.roles.includes(r.id);
              return (
                <button key={r.id} title={r.brief} onClick={() => set({ roles: on ? d.roles.filter((x) => x !== r.id) : [...d.roles, r.id] })} className={cn("rounded-full border px-2.5 py-1 text-[11.5px]", on ? "border-accent/60 bg-accent/15 text-fg" : "border-line text-muted hover:text-fg")}>
                  {on && <Check size={11} className="mr-1 inline" />}{r.title}
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label}>Criterios de aceptación (uno por línea)</label>
            <textarea value={d.criteria} onChange={(e) => set({ criteria: e.target.value })} rows={5} placeholder={"Hay 12 cofres y todos son alcanzables\nNingún cofre atraviesa paredes ni el suelo\nEl botín coincide con la rareza\nCero errores nuevos en la consola"} className={input} />
          </div>
          <div>
            <label className={label}>Límites (qué no debe tocar)</label>
            <textarea value={d.limits} onChange={(e) => set({ limits: e.target.value })} rows={5} placeholder={"No cambiar el arte existente\nNo tocar el sistema de guardado\nSolo escenas del mundo abierto"} className={input} />
          </div>
        </div>
        <div>
          <label className={label}>Evidencias</label>
          <div className="flex gap-4 text-[12.5px] text-fg-2">
            {([["tests", "Pruebas automáticas"], ["video", "Vídeo del resultado"], ["images", "Imágenes / capturas"]] as const).map(([k, l]) => (
              <label key={k} className="flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={d.evidence[k]} onChange={(e) => set({ evidence: { ...d.evidence, [k]: e.target.checked } })} className="accent-[var(--color-accent)]" /> {l}
              </label>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-1 flex items-center">
            <label className={cn(label, "mb-0 flex-1")}>Nodos (fases, en orden)</label>
            <button onClick={() => set({ nodes: defaultNodes() })} className="mr-2 text-[11px] text-muted hover:text-fg">Restaurar</button>
            <button onClick={() => set({ nodes: [...d.nodes, { id: uid(), title: "Nueva fase", instructions: "", status: "pending" }] })} className="flex items-center gap-1 text-[11px] text-accent hover:underline"><Plus size={11} /> Añadir nodo</button>
          </div>
          <div className="flex flex-col gap-2">
            {d.nodes.map((n, i) => (
              <div key={n.id} className="rounded-lg border border-line bg-surface/40 p-2.5">
                <div className="flex items-center gap-2">
                  <span className="grid size-5 shrink-0 place-items-center rounded bg-surface-2 text-[11px] text-fg-2">{i + 1}</span>
                  <input value={n.title} onChange={(e) => setNode(n.id, { title: e.target.value })} className={cn(input, "py-1 font-semibold")} />
                  <button onClick={() => move(i, -1)} disabled={i === 0} className="p-1 text-muted hover:text-fg disabled:opacity-30"><ArrowUp size={13} /></button>
                  <button onClick={() => move(i, 1)} disabled={i === d.nodes.length - 1} className="p-1 text-muted hover:text-fg disabled:opacity-30"><ArrowDown size={13} /></button>
                  <button onClick={() => set({ nodes: d.nodes.filter((x) => x.id !== n.id) })} className="p-1 text-muted hover:text-error"><X size={13} /></button>
                </div>
                <textarea value={n.instructions} onChange={(e) => setNode(n.id, { instructions: e.target.value })} rows={2} placeholder="Qué debe hacer el worker en esta fase" className={cn(input, "mt-2 text-[12px]")} />
              </div>
            ))}
          </div>
        </div>
        <p className="pb-4 text-[11.5px] leading-relaxed text-faint">La oleada usa la IA y el modelo elegidos en el chat activo, y el conocimiento de Intelligent Plus. Cada nodo es un turno del worker: si uno falla se reintenta una vez; si se detiene, puedes reanudarla desde el nodo pendiente. Todos los cambios se pueden deshacer desde el registro.</p>
      </div>
    </div>
  );
}
