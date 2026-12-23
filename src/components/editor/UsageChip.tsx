import { AnimatePresence, motion } from "framer-motion";
import { ExternalLink, Gauge, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { codex, type CodexLimits, type LimitWindow } from "../../services/codex";
import { useSettings } from "../../stores/settingsStore";
import { useChats } from "../../features/chat/chatStore";
import { useLibrary } from "../../features/library/libraryStore";
import { useUi } from "../../stores/uiStore";
import { isTauri } from "../../lib/platform";
import { cn } from "../../lib/cn";
import { formatAge, formatReset, isStale } from "../../features/usage/format";
import { startUsagePolling, type UsagePoll } from "../../features/usage/usagePoll";
import { useOverlay } from "../../lib/useOverlay";
import { useClaudeLimits } from "../../features/chat/claudeLimits";
import { ENGINES, isClaude as isClaudeEngine, pickEngine } from "../../features/chat/engine";
import { useEngines } from "../../features/chat/engines";

const fmtTokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(n));
const windowName = (m: number) => (m >= 10_000 ? "Semanal" : m >= 1_440 ? `${Math.round(m / 1440)} días` : `${Math.round(m / 60)} horas`);
const tone = (p: number) => (p >= 90 ? "bg-error" : p >= 70 ? "bg-warning" : "bg-accent");

function Bar({ w }: { w: LimitWindow }) {
  const p = Math.min(100, Math.max(0, w.usedPercent));
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between text-[12px]">
        <span className="text-fg-2">{windowName(w.windowMinutes)}</span>
        <span className="font-mono text-fg">{Math.round(p)} %</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-2"><div className={cn("h-full rounded-full", tone(p))} style={{ width: `${p}%` }} /></div>
      <span className="text-[11px] text-faint">{formatReset(w.resetsAt)}</span>
    </div>
  );
}

/** Bottom-bar usage chip; hover shows plan limits (from Codex's own logs) and engine details. */
export function UsageChip() {
  // The active chat's engine (each chat can use its own), else the default from Ajustes.
  const project = useLibrary((s) => s.current);
  const activeId = useUi((s) => (project ? s.activeThread[project] : undefined));
  const chatEngine = useChats((s) => (activeId ? s.threads[activeId]?.engine : undefined));
  const defaultEngine = useSettings((s) => s.engine);
  const engines = useEngines();
  const engine = engines.loaded
    ? pickEngine(chatEngine, defaultEngine, Object.fromEntries(Object.entries(engines.byEngine).map(([k, v]) => [k, !!v?.ready])))
    : chatEngine ?? defaultEngine;
  const codexModel = useSettings((s) => s.codexModel);
  const claudeModel = useSettings((s) => s.claudeModel);
  const isCodex = engine === "codex";
  const claudeLimits = useClaudeLimits((s) => s.limits);
  const isClaude = isClaudeEngine(engine);
  // Claude Code reports usage with every turn: 5-hour window and weekly window.
  const claudeBars: LimitWindow[] = isClaude && claudeLimits
    ? [claudeLimits.fiveHour && { usedPercent: claudeLimits.fiveHour.utilization * 100, windowMinutes: 300, resetsAt: claudeLimits.fiveHour.resetsAt }, claudeLimits.sevenDay && { usedPercent: claudeLimits.sevenDay.utilization * 100, windowMinutes: 10_080, resetsAt: claudeLimits.sevenDay.resetsAt }].filter((w): w is LimitWindow => !!w)
    : [];
  const busyCount = useChats((s) => Object.values(s.threads).filter((t) => t.busy).length);
  const [limits, setLimitsState] = useState<CodexLimits | null>(null);
  const useLimitsRef = useRef<CodexLimits | null>(null);
  const setLimits = (l: CodexLimits | null) => { useLimitsRef.current = l; setLimitsState(l); };
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const poll = useRef<UsagePoll | null>(null);
  const popover = useRef<HTMLDivElement>(null);
  // Short grace period so moving from the chip to the popover (or its buttons) never closes it.
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = () => { if (closeTimer.current) clearTimeout(closeTimer.current); closeTimer.current = null; };
  const show = () => { cancelClose(); setOpen(true); };
  const hide = () => { cancelClose(); closeTimer.current = setTimeout(() => setOpen(false), 250); };
  useEffect(() => cancelClose, []);
  useOverlay(open, popover); // native game is above the page: step aside only if the popover overlaps it
  useEffect(() => {
    if (!isTauri || engine !== "codex") return;
    const current = startUsagePolling({
      load: () => codex.limits(),
      onData: setLimits,
      onRefreshing: setRefreshing,
    });
    poll.current = current;
    return () => { current.stop(); poll.current = null; };
  }, [busyCount, engine]);
  const [note, setNote] = useState<string | null>(null);
  const refresh = async () => {
    const before = limits?.updatedAt;
    await (poll.current?.refresh() ?? Promise.resolve());
    // Codex only writes usage when it answers a request, so a reload often finds the same reading.
    setNote(before && useLimitsRef.current?.updatedAt === before ? "Sin datos nuevos: Codex actualiza el consumo al responder tu próximo mensaje." : null);
  };
  const p = engine === "codex" ? limits?.primary : claudeBars[0];
  const label = engine === "codex" ? (p ? `${limits?.plan ? `${limits.plan[0]!.toUpperCase()}${limits.plan.slice(1)} · ` : ""}${Math.round(p.usedPercent)} %` : "ChatGPT") : isClaude ? (p ? `Claude · ${Math.round(p.usedPercent)} %` : "Claude") : "API";

  return (
    <div className="relative" onMouseEnter={show} onMouseLeave={hide}>
      <button type="button" onClick={() => setOpen(!open)} className="flex h-5 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-faint hover:bg-surface-2 hover:text-fg-2">
        <Gauge size={11} />
        <span>{label}</span>
        {p && <span className="h-1 w-8 overflow-hidden rounded-full bg-surface-2"><span className={cn("block h-full", tone(p.usedPercent))} style={{ width: `${p.usedPercent}%` }} /></span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={popover}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            transition={{ duration: 0.14 }}
            className="absolute bottom-7 left-0 z-50 w-80 whitespace-nowrap rounded-xl bg-surface/95 p-3.5 font-sans tracking-normal shadow-pop backdrop-blur-xl"
          >
            <span aria-hidden className="absolute inset-x-0 -bottom-3 h-3" />
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2"><span className="text-[12.5px] font-semibold text-fg">Consumo</span>{isCodex && <button type="button" title="Actualizar consumo" aria-label="Actualizar consumo" onClick={() => void refresh()} className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"><RefreshCw size={12} className={refreshing ? "animate-spin" : undefined} /></button>}{isClaude && claudeLimits?.updatedAt && <span className={cn("text-[10.5px]", isStale(claudeLimits.updatedAt) ? "text-warning" : "text-faint")} title="Claude informa del consumo con cada respuesta">{formatAge(claudeLimits.updatedAt)}</span>}{isCodex && limits?.updatedAt && <span className={cn("text-[10.5px]", isStale(limits.updatedAt) ? "text-warning" : "text-faint")} title="Codex solo guarda el consumo cuando hace una petición; se actualizará con tu próximo mensaje">{formatAge(limits.updatedAt)}</span>}</div>
              <span className="min-w-0 truncate rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] text-muted">{isCodex ? `ChatGPT${limits?.plan ? ` ${limits.plan}` : ""} · Codex` : ENGINES[engine].name}</span>
            </div>
            {note && <p className="mb-2 whitespace-normal text-[11px] text-warning">{note}</p>}
            {isClaude ? (
              claudeBars.length ? <div className="flex flex-col gap-3">{claudeBars.map((w) => <Bar key={w.windowMinutes} w={w} />)}</div>
                : <p className="whitespace-normal text-[12px] text-muted">Aún no hay datos de consumo de Claude. Aparecerán tras la primera respuesta.</p>
            ) : !isCodex ? (
              <p className="whitespace-normal text-[12px] text-muted">Con API key se paga por uso; consulta el gasto en OpenAI.</p>
            ) : limits?.primary || limits?.secondary ? (
              <div className="flex flex-col gap-3">
                {limits.primary && <Bar w={limits.primary} />}
                {limits.secondary && <Bar w={limits.secondary} />}
                <div className="flex justify-between border-t border-line-soft pt-2 text-[11.5px] text-muted">
                  <span>Tokens en la última sesión</span>
                  <span className="font-mono text-fg-2">{fmtTokens(limits.sessionTokens)}</span>
                </div>
              </div>
            ) : (
              <p className="whitespace-normal text-[12px] text-muted">Aún no hay datos de límites de Codex. Aparecerán tras la primera respuesta con tu cuenta de ChatGPT.</p>
            )}
            <div className="mt-3 flex flex-col gap-1 border-t border-line-soft pt-2 text-[11.5px] text-muted">
              <div className="flex justify-between"><span>Motor del asistente</span><span className="text-fg-2">{ENGINES[engine].name}</span></div>
              {engine !== "api" && <div className="flex justify-between"><span>Modelo</span><span className="font-mono text-fg-2">{(isCodex ? codexModel : claudeModel) || "predeterminado"}</span></div>}
              {isClaude
                ? <button onClick={() => void openUrl("https://claude.ai/settings/usage")} className="mt-1 flex w-fit items-center gap-1 text-accent hover:underline">Uso en claude.ai <ExternalLink size={10} /></button>
                : <button onClick={() => void openUrl("https://platform.openai.com/usage")} className="mt-1 flex w-fit items-center gap-1 text-accent hover:underline">Uso de la API en OpenAI <ExternalLink size={10} /></button>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
