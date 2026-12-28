/**
 * Motor Drive AI: the selected AI as a background worker, apart from the chat. The team writes
 * "waves" (oleadas): an objective, its details, the roles to play, acceptance criteria and the
 * evidence wanted. A wave is a chain of nodes (analyse → implement → QA → evidence → report);
 * each node is one agent turn in the wave's own worker conversation, so its commands, logs,
 * tests, videos and images are all recorded. Waves run one at a time per project, in a queue.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "../../stores/persist";
import { uid } from "../../lib/id";
import { useChats } from "../chat/chatStore";
import { useUi } from "../../stores/uiStore";
import { notify } from "../../services/notify";

export type NodeStatus = "pending" | "running" | "done" | "failed" | "stopped" | "skipped";
export type WaveStatus = "draft" | "queued" | "running" | "done" | "failed" | "stopped";

export interface WaveNode {
  id: string;
  title: string;
  instructions: string;
  status: NodeStatus;
  startedAt?: number;
  endedAt?: number;
  /** The worker turn that ran this node (its messages carry the logs). */
  turnId?: string;
  attempts?: number;
}

export interface Wave {
  id: string;
  projectId: string;
  title: string;
  objective: string;
  details: string;
  roles: string[];
  /** One criterion per line; the report marks each ✓ or ✗. */
  criteria: string;
  /** What must not be touched / limits. */
  limits: string;
  evidence: { tests: boolean; video: boolean; images: boolean };
  nodes: WaveNode[];
  status: WaveStatus;
  threadId?: string;
  createdAt: number;
  queuedAt?: number;
  startedAt?: number;
  endedAt?: number;
  /** The worker's final report (last answer of the last node). */
  report?: string;
}

export const ROLES: { id: string; title: string; brief: string }[] = [
  { id: "qa", title: "QA Engineer", brief: "Ingeniero de QA de videojuegos: desconfía de todo, escribe pruebas automáticas reproducibles (tests/*.gd), las ejecuta, busca casos límite (colisiones, guardado, rendimiento, mando/teclado) y no da nada por bueno sin evidencia." },
  { id: "gameplay", title: "Smart Gameplay Engineer", brief: "Ingeniero de lógica de juego: entiende los sistemas existentes (escenas, señales, datos) antes de tocarlos y aplica criterio de diseño (ritmo, recompensa, dificultad, legibilidad) con números concretos." },
  { id: "level", title: "Level Designer", brief: "Diseñador de niveles: analiza el mapa (rutas, zonas, puntos de interés, visibilidad, progresión) y coloca contenido de forma estratégica, justificando cada posición." },
  { id: "tech-art", title: "Technical Artist", brief: "Artista técnico: respeta el estilo, la escala y las referencias del proyecto; anima, ilumina y ajusta VFX sin romper el rendimiento." },
  { id: "perf", title: "Performance Engineer", brief: "Ingeniero de rendimiento: mide antes y después (FPS, memoria, tiempos de carga) y no acepta regresiones." },
];

const node = (title: string, instructions: string): WaveNode => ({ id: uid(), title, instructions, status: "pending" });

/** The standard chain; the team can edit, reorder, add or remove nodes. */
export function defaultNodes(): WaveNode[] {
  return [
    node("Analizar el entorno", "Analiza a fondo el proyecto para este objetivo SIN modificar nada: escenas, mapas, scripts, datos y sistemas implicados. Localiza dónde y cómo encaja lo pedido. Escribe un plan numerado y concreto (archivos, nodos, posiciones/valores, riesgos) y la lista de pruebas que demostrarán cada criterio."),
    node("Implementar", "Ejecuta el plan del nodo anterior. Cambios mínimos, limpios y coherentes con el código existente; nada de placeholders. Si al implementar descubres que el plan falla, corrígelo y explica por qué."),
    node("Probar (QA)", "Escribe o actualiza pruebas automáticas en tests/*.gd que comprueben cada criterio de aceptación (y casos límite). Ejecútalas con Godot headless. Si algo falla, arréglalo y repite hasta que todo pase. Revisa también la consola de Godot: cero errores y avisos nuevos."),
    node("Evidencias", "Genera las evidencias visuales en la carpeta de resultado ($LEMON_PREVIEW): un vídeo corto del resultado funcionando y capturas de los puntos clave (por ejemplo, vista de cada cofre colocado o del mapa con las posiciones). Comprueba que se ve lo que se pide."),
    node("Informe", "Cierra la oleada con un informe final: qué se hizo (archivos), cómo se verificó (pruebas y resultados), cada criterio de aceptación marcado con ✓ o ✗ y su prueba, riesgos y qué queda pendiente. Si algún criterio está en ✗, dilo claramente."),
  ];
}

export function newWave(projectId: string): Wave {
  return {
    id: uid(),
    projectId,
    title: "",
    objective: "",
    details: "",
    roles: ["qa", "gameplay"],
    criteria: "",
    limits: "",
    evidence: { tests: true, video: true, images: true },
    nodes: defaultNodes(),
    status: "draft",
    createdAt: Date.now(),
  };
}

/** Everything the worker needs, repeated on every node so nothing is lost between turns. */
export function waveBrief(w: Wave): string {
  const roles = ROLES.filter((r) => w.roles.includes(r.id));
  const criteria = w.criteria.split("\n").map((l) => l.trim()).filter(Boolean);
  const ev = [w.evidence.tests && "pruebas automáticas que pasan", w.evidence.video && "vídeo del resultado", w.evidence.images && "capturas/imágenes"].filter(Boolean);
  return [
    `# Oleada de Motor Drive AI: «${w.title || "sin título"}»`,
    "Trabajas en modo WORKER, en segundo plano y sin supervisión: nadie va a contestarte preguntas. Decide con criterio profesional, documenta cada decisión y no te detengas a pedir confirmación. Si algo es imposible o peligroso, no lo hagas: explícalo en el informe.",
    roles.length ? `## Tus roles\n${roles.map((r) => `- **${r.title}**: ${r.brief}`).join("\n")}` : "",
    `## Objetivo\n${w.objective.trim() || w.title}`,
    w.details.trim() ? `## Detalles del objetivo\n${w.details.trim()}` : "",
    criteria.length ? `## Criterios de aceptación (todos deben cumplirse y probarse)\n${criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")}` : "",
    w.limits.trim() ? `## Límites (no los cruces)\n${w.limits.trim()}` : "",
    ev.length ? `## Evidencias obligatorias\n${ev.map((e) => `- ${e}`).join("\n")}` : "",
    `## Fases de la oleada\n${w.nodes.map((n, i) => `${i + 1}. ${n.title}`).join("\n")}`,
    "Registra el proceso con detalle: antes de cada paso di qué vas a hacer y por qué, y después qué salió (comandos, resultados de pruebas, errores y cómo los resolviste).",
  ].filter(Boolean).join("\n\n");
}

export function nodePrompt(w: Wave, i: number): string {
  const n = w.nodes[i]!;
  return `${waveBrief(w)}\n\n---\n\n# Fase ${i + 1} de ${w.nodes.length}: ${n.title}\n${n.instructions}\n\nHaz SOLO esta fase (las siguientes vendrán después) y termina con un resumen breve de la fase.`;
}

interface DriveState {
  waves: Record<string, Wave>;
  /** Wave open in the tab, per project. */
  selected: Record<string, string>;
  save: (w: Wave) => void;
  remove: (id: string) => void;
  select: (projectId: string, id: string) => void;
  /** Queues a wave; it starts when the project's worker is free. */
  run: (id: string) => void;
  stop: (id: string) => void;
}

const running = new Set<string>(); // projects whose worker loop is active
const stopRequested = new Set<string>(); // wave ids

export const useDrive = create<DriveState>()(
  persist(
    (set, get) => {
      const patch = (id: string, f: (w: Wave) => Partial<Wave>) =>
        set((s) => (s.waves[id] ? { waves: { ...s.waves, [id]: { ...s.waves[id]!, ...f(s.waves[id]!) } } } : s));
      const patchNode = (id: string, nodeId: string, p: Partial<WaveNode>) =>
        patch(id, (w) => ({ nodes: w.nodes.map((n) => (n.id === nodeId ? { ...n, ...p } : n)) }));

      /** Opens (or reuses) the wave's worker conversation with the AI selected in the chat. */
      const workerThread = (w: Wave): string => {
        const chats = useChats.getState();
        if (w.threadId && chats.threads[w.threadId]) return w.threadId;
        const cur = chats.threads[useUi.getState().activeThread[w.projectId] ?? ""];
        const id = chats.newThread(w.projectId, cur?.agentId ?? "general", { title: `Oleada · ${w.title || "sin título"}`, worker: true });
        if (cur?.engine) chats.setEngine(id, cur.engine);
        if (cur?.efforts) for (const [k, v] of Object.entries(cur.efforts)) chats.setEffort(id, k, v);
        patch(w.id, () => ({ threadId: id }));
        return id;
      };

      async function runWave(id: string) {
        const start = get().waves[id];
        if (!start) return;
        const threadId = workerThread(start);
        patch(id, () => ({ status: "running", startedAt: Date.now(), endedAt: undefined, report: undefined }));
        let outcome: WaveStatus = "done";
        const count = start.nodes.length;
        for (let i = 0; i < count; i++) {
          const w = get().waves[id];
          if (!w) return;
          const n = w.nodes[i]!;
          if (n.status === "done") continue; // resuming a stopped/failed wave
          if (stopRequested.has(id)) { outcome = "stopped"; break; }
          let ok = false;
          for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
            patchNode(id, n.id, { status: "running", startedAt: Date.now(), endedAt: undefined, attempts: attempt });
            const prompt = attempt === 1 ? nodePrompt(get().waves[id]!, i) : `${nodePrompt(get().waves[id]!, i)}\n\nEl intento anterior de esta fase falló o se cortó: revisa qué quedó hecho y complétala.`;
            await useChats.getState().send(threadId, prompt, []);
            const turn = useChats.getState().threads[threadId]?.turns.at(-1);
            patchNode(id, n.id, { turnId: turn?.id });
            if (turn?.status === "done") ok = true;
            else if (turn?.status === "stopped" || stopRequested.has(id)) break;
          }
          const status: NodeStatus = ok ? "done" : stopRequested.has(id) ? "stopped" : "failed";
          patchNode(id, n.id, { status, endedAt: Date.now() });
          if (!ok) { outcome = status === "stopped" ? "stopped" : "failed"; break; }
        }
        stopRequested.delete(id);
        const thread = useChats.getState().threads[threadId];
        const report = thread?.messages.filter((m) => m.kind === "assistant").at(-1);
        patch(id, (w) => ({
          status: outcome,
          endedAt: Date.now(),
          report: report && report.kind === "assistant" ? report.text : undefined,
          nodes: w.nodes.map((n) => (n.status === "pending" && outcome !== "done" ? { ...n, status: "skipped" as const } : n)),
        }));
        const title = get().waves[id]?.title || "Oleada";
        void notify(outcome === "done" ? "Oleada terminada" : outcome === "stopped" ? "Oleada detenida" : "La oleada falló", title);
      }

      async function loop(projectId: string) {
        if (running.has(projectId)) return;
        running.add(projectId);
        try {
          for (;;) {
            const next = Object.values(get().waves)
              .filter((w) => w.projectId === projectId && w.status === "queued")
              .sort((a, b) => (a.queuedAt ?? 0) - (b.queuedAt ?? 0))[0];
            if (!next) break;
            await runWave(next.id).catch((e) => patch(next.id, () => ({ status: "failed", endedAt: Date.now(), report: String(e) })));
          }
        } finally {
          running.delete(projectId);
        }
      }

      return {
        waves: {},
        selected: {},
        save: (w) => set((s) => ({ waves: { ...s.waves, [w.id]: w } })),
        remove: (id) => {
          const w = get().waves[id];
          if (!w || w.status === "running") return;
          set((s) => {
            const { [id]: _, ...rest } = s.waves;
            return { waves: rest };
          });
        },
        select: (projectId, id) => set((s) => ({ selected: { ...s.selected, [projectId]: id } })),
        run: (id) => {
          const w = get().waves[id];
          if (!w || w.status === "running" || w.status === "queued") return;
          // A finished wave runs again from scratch; a stopped/failed one resumes at its first unfinished node.
          const fresh = w.status === "done" || w.status === "draft";
          patch(id, (x) => ({
            status: "queued",
            queuedAt: Date.now(),
            nodes: x.nodes.map((n) => (fresh || n.status !== "done" ? { ...n, status: "pending" as const, turnId: fresh ? undefined : n.turnId } : n)),
          }));
          void loop(w.projectId);
        },
        stop: (id) => {
          const w = get().waves[id];
          if (!w) return;
          if (w.status === "queued") { patch(id, () => ({ status: "stopped" })); return; }
          if (w.status !== "running") return;
          stopRequested.add(id);
          if (w.threadId) useChats.getState().stop(w.threadId);
        },
      };
    },
    {
      ...persistOptions,
      name: "lemon.drive",
      partialize: ({ waves, selected }) => ({ waves, selected }),
      // A wave that was running or queued when the app closed did not finish: mark it stopped.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<DriveState>;
        const waves = Object.fromEntries(
          Object.entries(p.waves ?? {}).map(([k, w]) => [
            k,
            w.status === "running" || w.status === "queued"
              ? { ...w, status: "stopped" as const, nodes: w.nodes.map((n) => (n.status === "running" ? { ...n, status: "stopped" as const } : n)) }
              : w,
          ]),
        );
        return { ...current, waves, selected: p.selected ?? {} };
      },
    },
  ),
);

export const waveStatusLabel: Record<WaveStatus, string> = {
  draft: "Borrador",
  queued: "En cola",
  running: "Trabajando",
  done: "Terminada",
  failed: "Falló",
  stopped: "Detenida",
};
