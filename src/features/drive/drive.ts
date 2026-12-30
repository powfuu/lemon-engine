/**
 * Motor Drive AI: the selected AI as a background worker for LONG runs (30 min to a whole night).
 * A wave studies its references, writes a granular plan to disk, then works task by task — each
 * task one turn in a fresh engine session that re-reads the plan and journal from disk — with
 * quality reviews that add fix tasks, improvement cycles while time remains, evidence and a
 * final report. Every run gets its own worker conversation: earlier waves never leak into it.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "../../stores/persist";
import { uid } from "../../lib/id";
import { useChats } from "../chat/chatStore";
import { newWorkerThread } from "../chat/worker";
import { usableEngine } from "../chat/engines";
import { useSettings } from "../../stores/settingsStore";
import { notify } from "../../services/notify";
import { fs } from "../../services/workspace";
import { media } from "../../services/media";
import { useKnowledge } from "../knowledge/study";
import { isVideoUrl } from "../knowledge/knowledge";
import {
  driveDir, evidencePrompt, improvePrompt, parseTasks, planPrompt, reportPrompt, reviewPrompt, taskPrompt, tasksJson, upgradeWave, urlLines,
  type BriefContext, type TaskFile, type Wave, type WaveStatus,
} from "./plan";

export * from "./plan";

const MIN = 60_000;
/** Without a budget, a wave still never runs past this. */
const UNBOUNDED_CAP = 12 * 60 * MIN;
const REVIEW_EVERY_TASKS = 4;
const REVIEW_EVERY_MS = 25 * MIN;
const MAX_TASK_ATTEMPTS = 2;
/** Consecutive engine errors (rate limits, network) tolerated, with growing waits, before failing. */
const MAX_ENGINE_ERRORS = 6;

interface DriveState {
  waves: Record<string, Wave>;
  /** Wave open in the tab, per project. */
  selected: Record<string, string>;
  save: (w: Wave) => void;
  remove: (id: string) => void;
  select: (projectId: string, id: string) => void;
  /** Queues a wave. A stopped or failed run resumes where it was; otherwise a new run starts. */
  run: (id: string, fresh?: boolean) => void;
  stop: (id: string) => void;
}

const running = new Set<string>(); // projects whose worker loop is active
const stopRequested = new Set<string>(); // wave ids
let awake = 0;

class Stopped extends Error {}

const roots = (root: string) => ({ game: root, studio: null });
const sleep = (ms: number, id: string) =>
  new Promise<void>((ok) => {
    const end = Date.now() + ms;
    const t = window.setInterval(() => {
      if (Date.now() >= end || stopRequested.has(id)) { window.clearInterval(t); ok(); }
    }, 500);
  });

export const useDrive = create<DriveState>()(
  persist(
    (set, get) => {
      const patch = (id: string, f: (w: Wave) => Partial<Wave>) =>
        set((s) => (s.waves[id] ? { waves: { ...s.waves, [id]: { ...s.waves[id]!, ...f(s.waves[id]!) } } } : s));

      async function readTasks(root: string, dir: string): Promise<TaskFile | string> {
        try {
          return parseTasks((await fs.read(roots(root), `${dir}/tasks.json`)).text);
        } catch {
          return "No existe tasks.json";
        }
      }

      async function prepare(root: string, dir: string, w: Wave) {
        await fs.write(roots(root), ".lemon/drive/.gitignore", "*\n").catch(() => undefined);
        await fs.write(roots(root), ".lemon/drive/.gdignore", "").catch(() => undefined);
        const head = `# Diario · ${w.title || "Oleada"}\n\nInicio: ${new Date().toLocaleString()}\n\n`;
        await fs.read(roots(root), `${dir}/journal.md`).catch(() => fs.write(roots(root), `${dir}/journal.md`, head));
      }

      /** Ingests the wave's links with Intelligent Plus (frames, bursts, pages) before planning. */
      async function studyReferences(root: string, w: Wave) {
        const urls = urlLines(w.references);
        if (!urls.length) return;
        const ks = useKnowledge.getState();
        await ks.load(root).catch(() => undefined);
        const have = useKnowledge.getState().items[root] ?? [];
        const ids: string[] = [];
        for (const url of urls) {
          const known = have.find((i) => i.url === url);
          if (known) { ids.push(known.id); continue; }
          ids.push(await ks.add(root, {
            title: url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 80),
            kind: isVideoUrl(url) ? "video" : "link",
            aspects: ["style", "animation"],
            notes: `Referencia de la oleada «${w.title || "sin título"}» de Motor Drive AI. Objetivo: ${w.objective.slice(0, 400)}`,
            url,
            files: [],
            wave: w.id,
          }));
        }
        for (const [i, id] of ids.entries()) {
          if (stopRequested.has(w.id)) throw new Stopped();
          patch(w.id, () => ({ phase: `Estudiando referencias (${i + 1}/${ids.length}) con Intelligent Plus` }));
          await useKnowledge.getState().whenIdle(id);
        }
      }

      async function runWave(id: string) {
        const start = get().waves[id];
        if (!start) return;
        const root = start.projectId;
        const resume = (start.resumeFrom === "stopped" || start.resumeFrom === "failed") && !!start.runId && !!start.threadId && !!useChats.getState().threads[start.threadId] && !start.fresh;
        const runId = resume ? start.runId! : uid();
        const threadId = resume ? start.threadId! : await newWorkerThread(root, `Oleada · ${start.title || "sin título"}`);
        const startedAt = Date.now();
        const budgetEnd = start.budget > 0 ? startedAt + start.budget * MIN : undefined;
        const hardEnd = budgetEnd ? budgetEnd + Math.max(30 * MIN, start.budget * MIN * 0.25) : startedAt + UNBOUNDED_CAP;
        const dir = driveDir(id, runId);
        patch(id, (w) => ({
          status: "running", runId, threadId, startedAt, endedAt: undefined, report: undefined, error: undefined, fresh: undefined, resumeFrom: undefined,
          phase: "Preparando", cycle: resume ? w.cycle : 0, tasks: resume ? w.tasks : [],
          runs: [...(w.runs ?? []).filter((r) => r.id !== runId), { id: runId, threadId, startedAt, status: "running" as const }],
        }));
        if (awake++ === 0) void media.keepAwake(true);
        const poll = window.setInterval(() => {
          void readTasks(root, dir).then((f) => { if (typeof f !== "string") patch(id, () => ({ tasks: f.tasks })); });
        }, 5000);

        const thread = () => useChats.getState().threads[threadId];
        const engine = usableEngine(thread()?.engine, useSettings.getState().engine);
        const ctx: BriefContext = { dir: `${root.replace(/\\/g, "/")}/${dir}`, engine, openaiKey: await media.openaiKey(), budgetEnd, startedAt };
        let engineErrors = 0;

        /** One worker turn in a fresh session (the files carry the memory). */
        const turn = async (phase: string, prompt: string): Promise<boolean> => {
          for (;;) {
            if (stopRequested.has(id)) throw new Stopped();
            patch(id, () => ({ phase }));
            useChats.getState().resetSession(threadId);
            await useChats.getState().send(threadId, prompt, []);
            const t = thread()?.turns.at(-1);
            if (stopRequested.has(id) || t?.status === "stopped") throw new Stopped();
            if (t?.status === "done") { engineErrors = 0; return true; }
            if (++engineErrors >= MAX_ENGINE_ERRORS) throw new Error("El motor de IA falló varias veces seguidas (límite de uso o red). Reanuda la oleada más tarde: seguirá donde se quedó.");
            const wait = Math.min(15, 2 ** engineErrors) * MIN;
            patch(id, () => ({ phase: `${phase} · error del motor, reintento en ${Math.round(wait / MIN)} min` }));
            await sleep(wait, id);
          }
        };
        const now = () => Date.now();
        const outOfTime = () => (budgetEnd ? now() >= budgetEnd : false) || now() >= hardEnd;

        let outcome: WaveStatus = "done";
        try {
          await prepare(root, dir, start);
          if (!resume) await studyReferences(root, start);

          // Plan (once per run).
          let file = await readTasks(root, dir);
          if (typeof file === "string") {
            for (let attempt = 1; attempt <= 3 && typeof file === "string"; attempt++) {
              const extra = attempt > 1 ? `\n\nEl intento anterior no dejó un tasks.json válido (${file}). Escríbelo bien.` : "";
              await turn(attempt > 1 ? "Planificando (corrigiendo tasks.json)" : "Analizando y planificando", planPrompt(get().waves[id]!, ctx) + extra);
              file = await readTasks(root, dir);
            }
            if (typeof file === "string") throw new Error(`No se pudo crear el plan: ${file}`);
          }
          patch(id, () => ({ tasks: (file as TaskFile).tasks }));

          const attempts = new Map<string, number>();
          let sinceReview = 0;
          let lastReview = now();
          let finalReviewed = false;
          let idleCycles = 0;
          let good = file as TaskFile;

          for (;;) {
            if (stopRequested.has(id)) throw new Stopped();
            const f = await readTasks(root, dir);
            if (typeof f !== "string") good = f;
            patch(id, () => ({ tasks: good.tasks }));
            const next = good.tasks.find((t) => t.status === "doing") ?? good.tasks.find((t) => t.status === "pending");

            if (next) {
              if (outOfTime()) break;
              const n = (attempts.get(next.id) ?? 0) + 1;
              attempts.set(next.id, n);
              if (n > MAX_TASK_ATTEMPTS) {
                const tasks = good.tasks.map((t) => (t.id === next.id ? { ...t, status: "blocked" as const, result: t.result ?? `Bloqueada tras ${MAX_TASK_ATTEMPTS} intentos sin terminarse` } : t));
                good = { ...good, tasks };
                await fs.write(roots(root), `${dir}/tasks.json`, tasksJson(good));
                continue;
              }
              const index = good.tasks.indexOf(next);
              const retry = n > 1 ? "\n\nEl intento anterior de esta tarea no la dejó en \"done\": revisa qué quedó hecho, termínala o márcala \"blocked\" con el motivo." : "";
              await turn(`Tarea ${index + 1}/${good.tasks.length}: ${next.title}`, taskPrompt(get().waves[id]!, ctx, next, index, good) + retry);
              sinceReview++;
              const pending = good.tasks.some((t) => t.status === "pending" && t.id !== next.id);
              if (pending && (sinceReview >= REVIEW_EVERY_TASKS || now() - lastReview >= REVIEW_EVERY_MS) && !outOfTime()) {
                await turn("Revisión de calidad (Art Director + QA)", reviewPrompt(get().waves[id]!, ctx, false));
                sinceReview = 0;
                lastReview = now();
              }
              continue;
            }

            // Plan finished.
            if (outOfTime()) break;
            if (!finalReviewed) {
              finalReviewed = true;
              await turn("Revisión final del plan", reviewPrompt(get().waves[id]!, ctx, true));
              continue;
            }
            const timeLeft = budgetEnd ? budgetEnd - now() : 0;
            if (good.complete || timeLeft < 10 * MIN || idleCycles >= 2) break;
            const cycle = (get().waves[id]?.cycle ?? 0) + 1;
            patch(id, () => ({ cycle }));
            const before = good.tasks.length;
            await turn(`Ciclo de mejora ${cycle}`, improvePrompt(get().waves[id]!, ctx, cycle));
            const after = await readTasks(root, dir);
            if (typeof after !== "string") good = after;
            idleCycles = good.tasks.length > before ? 0 : idleCycles + 1;
            finalReviewed = good.tasks.length > before ? false : finalReviewed;
          }

          const w = get().waves[id]!;
          if (w.evidence.tests || w.evidence.video || w.evidence.images) await turn("Evidencias", evidencePrompt(w, ctx));
          await turn("Informe final", reportPrompt(w, ctx));
        } catch (e) {
          if (e instanceof Stopped) outcome = "stopped";
          else {
            outcome = "failed";
            patch(id, () => ({ error: e instanceof Error ? e.message : String(e) }));
          }
        } finally {
          window.clearInterval(poll);
          if (--awake === 0) void media.keepAwake(false);
        }

        stopRequested.delete(id);
        let report: string | undefined;
        try {
          report = (await fs.read(roots(root), `${dir}/report.md`)).text;
        } catch {
          const last = thread()?.messages.filter((m) => m.kind === "assistant").at(-1);
          report = outcome === "done" && last && last.kind === "assistant" ? last.text : undefined;
        }
        const final = await readTasks(root, dir);
        patch(id, (w) => ({
          status: outcome,
          endedAt: Date.now(),
          phase: undefined,
          report,
          tasks: typeof final === "string" ? w.tasks : final.tasks,
          runs: (w.runs ?? []).map((r) => (r.id === runId ? { ...r, endedAt: Date.now(), status: outcome } : r)),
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
            await runWave(next.id).catch((e) => patch(next.id, () => ({ status: "failed", endedAt: Date.now(), phase: undefined, error: String(e) })));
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
          if (!w || w.status === "running" || w.status === "queued") return;
          set((s) => {
            const { [id]: _, ...rest } = s.waves;
            return { waves: rest };
          });
        },
        select: (projectId, id) => set((s) => ({ selected: { ...s.selected, [projectId]: id } })),
        run: (id, fresh) => {
          const w = get().waves[id];
          if (!w || w.status === "running" || w.status === "queued") return;
          // A stopped/failed run resumes (same folder, tasks and log); `fresh` forces a new run.
          patch(id, () => ({ status: "queued", queuedAt: Date.now(), resumeFrom: w.status, fresh: fresh ? true : undefined }));
          void loop(w.projectId);
        },
        stop: (id) => {
          const w = get().waves[id];
          if (!w) return;
          if (w.status === "queued") { patch(id, () => ({ status: w.resumeFrom === "failed" ? "failed" : "stopped" })); return; }
          if (w.status !== "running") return;
          stopRequested.add(id);
          if (w.threadId) useChats.getState().stop(w.threadId);
        },
      };
    },
    {
      ...persistOptions,
      name: "lemon.drive",
      version: 2,
      // Older waves are upgraded in merge (upgradeWave); without this zustand drops them on load.
      migrate: (persisted) => persisted as DriveState,
      partialize: ({ waves, selected }) => ({ waves, selected }),
      // Upgrades first-version waves; a wave that was running or queued when the app closed is
      // stopped, and resumes where it was when run again.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<DriveState>;
        const waves = Object.fromEntries(
          Object.entries(p.waves ?? {}).map(([k, raw]) => {
            const w = upgradeWave(raw as Wave);
            return [k, w.status === "running" || w.status === "queued" ? { ...w, status: "stopped" as const, phase: undefined } : w];
          }),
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
