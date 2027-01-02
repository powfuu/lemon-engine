import { useEffect, useMemo, useState } from "react";
import { Ban, Bot, Check, CircleDashed, Clock, Loader2, Play, Plus, RotateCcw, Square, Trash2, Workflow } from "lucide-react";
import { BUDGETS, ROLES, driveDir, newWave, useDrive, waveStatusLabel, type DriveTask, type Wave, type WaveStatus } from "../../features/drive/drive";
import { useChats } from "../../features/chat/chatStore";
import { workerEngineLabel } from "../../features/chat/worker";
import { fs } from "../../services/workspace";
import { ChatView, RichText } from "../chat/ChatView";
import { uid } from "../../lib/id";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";
import { Select } from "../ui/Select";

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

function TaskIcon({ s }: { s: DriveTask["status"] }) {
  if (s === "doing") return <Loader2 size={12} className="shrink-0 animate-spin text-accent" />;
  if (s === "done") return <Check size={12} className="shrink-0 text-success" />;
  if (s === "blocked") return <Ban size={12} className="shrink-0 text-error" />;
  return <CircleDashed size={12} className="shrink-0 text-faint" />;
}

const hm = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
};

/** Re-renders every few seconds while something runs, so times tick. */
function useTick(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => set((n) => n + 1), 5000);
    return () => window.clearInterval(t);
  }, [on]);
}

const counts = (tasks: DriveTask[] = []) => ({
  done: tasks.filter((t) => t.status === "done").length,
  blocked: tasks.filter((t) => t.status === "blocked").length,
  total: tasks.length,
});

export function DriveView({ root }: { root: string }) {
  const waves = useDrive((s) => s.waves);
  const selectedId = useDrive((s) => s.selected[root]);
  const list = useMemo(() => Object.values(waves).filter((w) => w.projectId === root).sort((a, b) => b.createdAt - a.createdAt), [waves, root]);
  const selected = (selectedId && waves[selectedId]?.projectId === root ? waves[selectedId] : undefined) ?? list[0];
  const create = () => {
    const w = newWave(root, uid());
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
          {list.length === 0 && <div className="px-3 py-6 text-center text-[12px] leading-relaxed text-faint">Crea una oleada: un objetivo grande que la IA trabaja sola durante horas, con plan, revisiones, pruebas, vídeo e informe.</div>}
          {list.map((w) => {
            const c = counts(w.tasks);
            return (
              <button key={w.id} onClick={() => useDrive.getState().select(root, w.id)} className={cn("flex w-full flex-col gap-1 px-3 py-2 text-left", selected?.id === w.id ? "bg-accent/12" : "hover:bg-surface-2")}>
                <span className="truncate text-[12.5px] text-fg">{w.title || "Oleada sin título"}</span>
                <span className="flex items-center gap-1.5 text-[11px] text-faint">
                  <span className={cn("rounded px-1.5 py-px font-medium", statusTone[w.status])}>{waveStatusLabel[w.status]}</span>
                  {c.total > 0 && <span>{c.done}/{c.total} tareas</span>}
                </span>
              </button>
            );
          })}
        </div>
      </aside>
      <section className="relative min-w-0 flex-1">
        {selected ? <WaveDetail key={selected.id} w={selected} /> : (
          <div className="grid h-full place-items-center p-8 text-center">
            <div className="max-w-lg">
              <Bot size={26} className="mx-auto mb-3 text-accent" />
              <div className="text-[15px] font-semibold text-fg">La IA trabajando sola, durante horas</div>
              <p className="mt-2 text-[12.5px] leading-relaxed text-muted">Pensado para objetivos grandes («redibuja todo el mapa en estilo anime», «coloca y equilibra los cofres del mundo abierto»). Dale referencias (vídeos, páginas), un tiempo (30 min, 5 h, toda la noche) y permisos. La IA estudia las referencias, escribe un plan de decenas de tareas y las hace una a una con revisiones de calidad, pruebas, capturas y vídeo, hasta agotar el tiempo. Tu chat sigue libre.</p>
              <button onClick={create} className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-[12.5px] font-semibold text-black"><Plus size={13} /> Nueva oleada</button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

/** A text file of the run folder, refreshed while the wave runs. */
function useRunFile(w: Wave, name: string, on: boolean) {
  const [text, setText] = useState<string | null>(null);
  const live = w.status === "running";
  useEffect(() => {
    if (!on || !w.runId) return;
    let alive = true;
    const load = () => void fs.read({ game: w.projectId, studio: null }, `${driveDir(w.id, w.runId!)}/${name}`).then((r) => alive && setText(r.text), () => alive && setText(null));
    load();
    const t = live ? window.setInterval(load, 8000) : undefined;
    return () => { alive = false; if (t) window.clearInterval(t); };
  }, [w.projectId, w.id, w.runId, name, on, live]);
  return text;
}

type Tab = "tasks" | "log" | "journal" | "plan" | "report";

function WaveDetail({ w }: { w: Wave }) {
  const [editing, setEditing] = useState(w.status === "draft");
  const [tab, setTab] = useState<Tab>(w.report ? "report" : "tasks");
  const live = w.status === "running" || w.status === "queued";
  useTick(live);
  const thread = useChats((s) => (w.threadId ? s.threads[w.threadId] : undefined));
  const journal = useRunFile(w, "journal.md", tab === "journal");
  const plan = useRunFile(w, "plan.md", tab === "plan");
  if (editing && !live) return <WaveForm w={w} onDone={() => setEditing(false)} />;
  const c = counts(w.tasks);
  const canRun = !live && !!(w.objective.trim() || w.title.trim());
  const resumable = (w.status === "stopped" || w.status === "failed") && !!w.runId;
  const elapsed = w.startedAt ? (w.endedAt ?? Date.now()) - w.startedAt : 0;
  const budget = w.budget * 60000;
  const pct = budget ? Math.min(100, (elapsed / budget) * 100) : c.total ? ((c.done + c.blocked) / c.total) * 100 : 0;
  const stages = [...new Set((w.tasks ?? []).map((t) => t.stage ?? ""))];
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
              {resumable && <button disabled={!canRun} onClick={() => useDrive.getState().run(w.id)} title="Sigue con las tareas pendientes, en la misma carpeta y registro" className="flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1 text-[11.5px] text-fg hover:bg-line"><Play size={11} /> Reanudar</button>}
              <button disabled={!canRun} onClick={() => useDrive.getState().run(w.id, true)} className="flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-[11.5px] font-semibold text-black disabled:opacity-40">
                {w.status === "draft" ? <><Play size={11} /> Ejecutar oleada</> : <><RotateCcw size={11} /> Nueva ejecución</>}
              </button>
            </>
          )}
        </div>
        <p className="mt-1 line-clamp-2 text-[12px] text-muted">{w.objective}</p>
        {(w.startedAt || live) && (
          <div className="mt-3">
            <div className="h-1.5 overflow-hidden rounded-full bg-surface-2"><div className={cn("h-full rounded-full transition-all", w.status === "failed" ? "bg-error" : "bg-accent")} style={{ width: `${pct}%` }} /></div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-faint">
              <span className="flex items-center gap-1"><Clock size={11} /> {hm(elapsed)}{budget ? ` de ${hm(budget)}` : ""}</span>
              {c.total > 0 && <span>{c.done}/{c.total} tareas{c.blocked ? ` · ${c.blocked} bloqueadas` : ""}</span>}
              {(w.cycle ?? 0) > 0 && <span>ciclo de mejora {w.cycle}</span>}
              {w.status === "queued" && <span className="text-warning">Esperando a que termine otra oleada de este proyecto</span>}
            </div>
            {w.phase && <div className="mt-1 truncate text-[12px] text-fg-2"><Loader2 size={11} className="mr-1 inline animate-spin text-accent" />{w.phase}</div>}
            {w.error && <div className="mt-1 text-[12px] text-error">{w.error}</div>}
          </div>
        )}
      </header>
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-3">
        {([["tasks", "Tareas"], ["log", "Registro en vivo"], ["journal", "Diario"], ["plan", "Plan"], ["report", "Informe"]] as const).map(([t, l]) => (
          <button key={t} onClick={() => setTab(t)} className={cn("rounded-md px-2.5 py-1 text-[12px]", tab === t ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>{l}</button>
        ))}
      </div>
      <div className="relative min-h-0 flex-1">
        {tab === "log" ? (
          thread ? <div className="absolute inset-0"><ChatView id={thread.id} readOnly /></div> : <Empty text="Aún no ha empezado." />
        ) : tab === "tasks" ? (
          <div className="absolute inset-0 overflow-y-auto px-4 py-3">
            {!w.tasks?.length ? <Empty text={live ? "La IA está estudiando las referencias y escribiendo el plan…" : "Sin plan todavía."} /> : stages.map((st) => (
              <div key={st} className="mb-3">
                {st && <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{st}</div>}
                {w.tasks!.filter((t) => (t.stage ?? "") === st).map((t) => (
                  <div key={t.id} title={[t.detail, t.verify && `Verificación: ${t.verify}`].filter(Boolean).join("\n\n")} className={cn("flex items-start gap-2 rounded-md px-2 py-1.5", t.status === "doing" && "bg-accent/10")}>
                    <span className="mt-0.5"><TaskIcon s={t.status} /></span>
                    <div className="min-w-0 flex-1">
                      <div className={cn("text-[12.5px]", t.status === "done" ? "text-fg-2" : "text-fg")}><span className="mr-1.5 text-faint">{t.id}</span>{t.title}</div>
                      {t.result && <div className="mt-0.5 text-[11.5px] leading-snug text-muted">{t.result}</div>}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <div className="absolute inset-0 overflow-y-auto px-5 py-4">
            {(() => {
              const text = tab === "journal" ? journal : tab === "plan" ? plan : w.report;
              return text ? <div className="mx-auto max-w-3xl text-[13.5px] leading-[1.7] text-fg/90"><RichText text={text} root={w.projectId} /></div>
                : <Empty text={tab === "report" ? (live ? "El informe aparecerá al final." : "Sin informe todavía.") : "Todavía no existe."} />;
            })()}
          </div>
        )}
      </div>
      {thread && <div className="shrink-0 border-t border-line px-4 py-1.5 text-[11px] text-faint">Archivos de la ejecución: <span className="font-mono">{w.runId ? driveDir(w.id, w.runId) : ""}</span></div>}
    </div>
  );
}

const Empty = ({ text }: { text: string }) => <div className="p-6 text-[12.5px] text-faint">{text}</div>;

function WaveForm({ w, onDone }: { w: Wave; onDone: () => void }) {
  const [d, setD] = useState<Wave>(w);
  const save = useDrive((s) => s.save);
  // Autosave: nothing written is lost if the tab closes.
  useEffect(() => { const t = window.setTimeout(() => save(d), 300); return () => window.clearTimeout(t); }, [d, save]);
  const set = (p: Partial<Wave>) => setD((x) => ({ ...x, ...p }));
  const ready = !!d.title.trim() && !!d.objective.trim();
  const remove = async () => {
    if (await confirmDialog({ title: "Borrar oleada", message: `Se borrará «${d.title || "Oleada sin título"}».`, okLabel: "Borrar" })) useDrive.getState().remove(d.id);
  };
  const engine = useMemo(() => workerEngineLabel(d.projectId), [d.projectId]);
  const checks = <K extends "permissions" | "evidence">(k: K, items: readonly (readonly [keyof Wave[K], string])[]) => (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px] text-fg-2">
      {items.map(([key, l]) => (
        <label key={String(key)} className="flex cursor-pointer items-center gap-1.5">
          <input type="checkbox" checked={!!d[k][key]} onChange={(e) => set({ [k]: { ...d[k], [key]: e.target.checked } } as Partial<Wave>)} className="accent-[var(--color-accent)]" /> {l}
        </label>
      ))}
    </div>
  );
  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-5 py-5">
        <div className="flex items-center gap-2">
          <span className="text-[14.5px] font-semibold text-fg">{w.status === "draft" ? "Nueva oleada" : "Editar oleada"}</span>
          <div className="flex-1" />
          <button onClick={() => void remove()} title="Borrar" className="rounded-md p-1.5 text-muted hover:bg-error/15 hover:text-error"><Trash2 size={14} /></button>
          {w.status !== "draft" && <button onClick={() => { save(d); onDone(); }} className="rounded-md px-2 py-1 text-[12px] text-fg-2 hover:bg-surface-2">Hecho</button>}
          <button disabled={!ready} onClick={() => { save(d); useDrive.getState().run(d.id, true); onDone(); }} className="flex items-center gap-1 rounded-md bg-accent px-3 py-1.5 text-[12px] font-semibold text-black disabled:opacity-40"><Play size={12} /> Ejecutar oleada</button>
        </div>
        <div>
          <label className={label}>Título</label>
          <input autoFocus value={d.title} onChange={(e) => set({ title: e.target.value })} placeholder="Redibujar el mapa en estilo anime" className={input} />
        </div>
        <div>
          <label className={label}>Objetivo</label>
          <textarea value={d.objective} onChange={(e) => set({ objective: e.target.value })} rows={2} placeholder="Cambiar el arte de todo el mapa del juego (fondos, suelos, vegetación, props) a un estilo anime como el de las referencias." className={input} />
        </div>
        <div>
          <label className={label}>Detalles</label>
          <textarea value={d.details} onChange={(e) => set({ details: e.target.value })} rows={5} placeholder={"Cuantos más detalles, mejor resultado. Por ejemplo:\n- Zonas: Bosque de Linde, patio del templo, aldea.\n- Línea limpia y fina, sombreado cel de 2 tonos, cielos con nubes pintadas.\n- Mantener la escala y las colisiones actuales."} className={cn(input, "font-mono text-[12px]")} />
        </div>
        <div>
          <label className={label}>Referencias (vídeos de YouTube, páginas web… una por línea)</label>
          <textarea value={d.references} onChange={(e) => set({ references: e.target.value })} rows={3} placeholder={"https://www.youtube.com/watch?v=…\nhttps://www.artstation.com/artwork/…"} className={cn(input, "font-mono text-[12px]")} />
          <p className="mt-1 text-[11px] text-faint">Antes de planificar, Intelligent Plus descarga y estudia cada una (fotogramas, ráfagas de animación, textos e imágenes de las páginas) y las usa como referencia de estilo al generar arte.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label}>Tiempo de trabajo</label>
            <Select ariaLabel="Tiempo de trabajo" value={String(d.budget)} onChange={(v) => set({ budget: Number(v) })} className="w-full"
              options={BUDGETS.map((b) => ({ value: String(b.minutes), label: b.label }))} />
            <p className="mt-1 text-[11px] text-faint">Si acaba el plan antes, sigue con revisiones y ciclos de mejora hasta agotar el tiempo. El equipo no se suspende mientras trabaja.</p>
          </div>
          <div>
            <label className={label}>Etapas (opcional, una por línea)</label>
            <textarea value={d.milestones} onChange={(e) => set({ milestones: e.target.value })} rows={3} placeholder={"Fondos y cielo\nSuelos y tiles\nVegetación y props\nIluminación y pulido"} className={input} />
          </div>
        </div>
        <div>
          <label className={label}>Permisos (autorización explícita para esta oleada)</label>
          {checks("permissions", [["art", "Modificar arte existente"], ["generate", "Generar imágenes nuevas"], ["code", "Modificar código"], ["scenes", "Modificar escenas"]] as const)}
          <p className="mt-1 text-[11px] text-faint">Prevalece sobre «Conservar el diseño» para lo que pide el objetivo. Los originales se copian a la carpeta de la ejecución antes de sustituirlos.</p>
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
            <textarea value={d.criteria} onChange={(e) => set({ criteria: e.target.value })} rows={4} placeholder={"Todas las zonas del mapa usan el nuevo estilo\nEl estilo se parece a las referencias\nNingún sprite cambia de escala ni rompe colisiones\nCero errores nuevos en la consola"} className={input} />
          </div>
          <div>
            <label className={label}>Límites (qué no debe tocar)</label>
            <textarea value={d.limits} onChange={(e) => set({ limits: e.target.value })} rows={4} placeholder={"No tocar los personajes\nNo cambiar la jugabilidad ni el sistema de guardado"} className={input} />
          </div>
        </div>
        <div>
          <label className={label}>Evidencias al final</label>
          {checks("evidence", [["tests", "Pruebas automáticas"], ["video", "Vídeo del resultado"], ["images", "Capturas antes/después"]] as const)}
        </div>
        <p className="pb-4 text-[11.5px] leading-relaxed text-faint">
          Trabajará con <span className="text-fg-2">{engine}</span> (la IA del chat activo, al máximo esfuerzo), en una conversación nueva y aparte. Cada tarea empieza con contexto limpio y lee el plan y el diario guardados en el proyecto, así que aguanta horas sin perder el hilo. Si se detiene o el motor falla, «Reanudar» sigue donde se quedó.
        </p>
      </div>
    </div>
  );
}
