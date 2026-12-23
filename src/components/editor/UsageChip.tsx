import { AnimatePresence, motion } from "framer-motion";
import { ExternalLink, Gauge, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { codex, type CodexLimits, type LimitWindow } from "../../services/codex";
import { useSettings } from "../../stores/settingsStore";
import { useChats } from "../../features/chat/chatStore";
import { isTauri } from "../../lib/platform";
import { cn } from "../../lib/cn";
import { formatAge, formatReset, isStale } from "../../features/usage/format";
import { startUsagePolling, type UsagePoll } from "../../features/usage/usagePoll";
import { useOverlay } from "../../lib/useOverlay";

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
  const engine = useSettings((s) => s.engine);
  const codexModel = useSettings((s) => s.codexModel);
  const busyCount = useChats((s) => Object.values(s.threads).filter((t) => t.busy).length);
  const [limits, setLimits] = useState<CodexLimits | null>(null);
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const poll = useRef<UsagePoll | null>(null);
  const popover = useRef<HTMLDivElement>(null);
  useOverlay(open, popover); // native game is above the page: step aside only if the popover overlaps it
  useEffect(() => {
    if (!isTauri) return;
    const current = startUsagePolling({
      load: () => codex.limits(),
      onData: setLimits,
      onRefreshing: setRefreshing,
    });
    poll.current = current;
    return () => { current.stop(); poll.current = null; };
  }, [busyCount]);
  const refresh = () => poll.current?.refresh() ?? Promise.resolve();
  const p = limits?.primary;
  const label = engine === "codex" ? (p ? `${limits?.plan ? `${limits.plan[0]!.toUpperCase()}${limits.plan.slice(1)} · ` : ""}${Math.round(p.usedPercent)} %` : "ChatGPT") : "API";

  return (
    <div className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" onClick={() => setOpen(!open)} className="flex h-5 items-center gap-1.5 rounded-full px-2 text-faint hover:bg-surface-2 hover:text-fg-2">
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
            className="absolute bottom-7 left-0 z-50 w-72 rounded-xl bg-surface/95 p-3.5 font-sans tracking-normal shadow-pop backdrop-blur-xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2"><span className="text-[12.5px] font-semibold text-fg">Consumo</span><button type="button" title="Actualizar consumo" aria-label="Actualizar consumo" onClick={() => void refresh()} className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"><RefreshCw size={12} className={refreshing ? "animate-spin" : undefined} /></button>{limits?.updatedAt && <span className={cn("text-[10.5px]", isStale(limits.updatedAt) ? "text-warning" : "text-faint")} title="Codex solo actualiza el consumo al hacer una petición">{formatAge(limits.updatedAt)}</span>}</div>
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] text-muted">{engine === "codex" ? `ChatGPT${limits?.plan ? ` ${limits.plan}` : ""} · Codex` : "API key de OpenAI"}</span>
            </div>
            {limits?.primary || limits?.secondary ? (
              <div className="flex flex-col gap-3">
                {limits.primary && <Bar w={limits.primary} />}
                {limits.secondary && <Bar w={limits.secondary} />}
                <div className="flex justify-between border-t border-line-soft pt-2 text-[11.5px] text-muted">
                  <span>Tokens en la última sesión</span>
                  <span className="font-mono text-fg-2">{fmtTokens(limits.sessionTokens)}</span>
                </div>
              </div>
            ) : (
              <p className="text-[12px] text-muted">Aún no hay datos de límites de Codex. Aparecerán tras la primera respuesta con tu cuenta de ChatGPT.</p>
            )}
            <div className="mt-3 flex flex-col gap-1 border-t border-line-soft pt-2 text-[11.5px] text-muted">
              <div className="flex justify-between"><span>Motor del asistente</span><span className="text-fg-2">{engine === "codex" ? "Cuenta de ChatGPT" : "API key"}</span></div>
              {engine === "codex" && <div className="flex justify-between"><span>Modelo</span><span className="font-mono text-fg-2">{codexModel || "predeterminado"}</span></div>}
              <button onClick={() => void openUrl("https://platform.openai.com/usage")} className="mt-1 flex w-fit items-center gap-1 text-accent hover:underline">Uso de la API en OpenAI <ExternalLink size={10} /></button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
