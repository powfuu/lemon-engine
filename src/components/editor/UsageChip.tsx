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
import { useClaudeModels } from "../../features/agents/claudeModels";
import { isClaude as isClaudeEngine, pickEngine } from "../../features/chat/engine";
import { useEngines } from "../../features/chat/engines";

// App-launch time: usage only counts as "live" once there's a reading from this session, so neither
// account shows stale persisted numbers before you send a message (matches Claude's behaviour).
const SESSION_START = Date.now();
const fresh = (iso?: string | null) => !!iso && new Date(iso).getTime() >= SESSION_START - 60_000;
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

/** One account's usage column (Claude or ChatGPT/Codex). */
function ClaudeColumn({ bars, updatedAt }: { bars: LimitWindow[]; updatedAt?: string }) {
  const live = fresh(updatedAt);
  const loadModels = useClaudeModels((s) => s.load);
  const [spin, setSpin] = useState(false);
  const refresh = async () => { setSpin(true); await loadModels(); window.setTimeout(() => setSpin(false), 400); };
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] text-muted">Claude · Cuenta</span>
          <button type="button" title="Actualizar datos y modelos de Claude" aria-label="Actualizar" onClick={() => void refresh()} className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"><RefreshCw size={12} className={spin ? "animate-spin" : undefined} /></button>
        </div>
        {updatedAt && <span className={cn("text-[10.5px]", isStale(updatedAt) ? "text-warning" : "text-faint")} title="Claude informa del consumo con cada respuesta">{formatAge(updatedAt)}</span>}
      </div>
      {live && bars.length ? bars.map((w) => <Bar key={w.windowMinutes} w={w} />) : <p className="whitespace-normal text-[12px] text-muted">Sin datos aún. Aparecen tras la primera respuesta.</p>}
      <button onClick={() => void openUrl("https://claude.ai/settings/usage")} className="mt-auto flex w-fit items-center gap-1 pt-1 text-[11.5px] text-accent hover:underline">Uso en claude.ai <ExternalLink size={10} /></button>
    </div>
  );
}

function CodexColumn({ limits, refreshing, note, onRefresh }: { limits: CodexLimits | null; refreshing: boolean; note: string | null; onRefresh: () => void }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] text-muted">ChatGPT{limits?.plan ? ` ${limits.plan}` : ""} · Codex</span>
        <div className="flex items-center gap-1.5">
          {limits?.updatedAt && <span className={cn("text-[10.5px]", isStale(limits.updatedAt) ? "text-warning" : "text-faint")} title="Codex guarda el consumo al hacer una petición; se actualiza con tu próximo mensaje">{formatAge(limits.updatedAt)}</span>}
          <button type="button" title="Actualizar consumo" aria-label="Actualizar consumo" onClick={onRefresh} className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"><RefreshCw size={12} className={refreshing ? "animate-spin" : undefined} /></button>
        </div>
      </div>
      {note && <p className="whitespace-normal text-[11px] text-warning">{note}</p>}
      {fresh(limits?.updatedAt) && (limits?.primary || limits?.secondary) ? (
        <>
          {limits.primary && <Bar w={limits.primary} />}
          {limits.secondary && <Bar w={limits.secondary} />}
          <div className="flex justify-between border-t border-line-soft pt-2 text-[11.5px] text-muted">
            <span>Tokens última sesión</span>
            <span className="font-mono text-fg-2">{fmtTokens(limits.sessionTokens)}</span>
          </div>
        </>
      ) : <p className="whitespace-normal text-[12px] text-muted">Sin datos aún. Aparecen tras la primera respuesta.</p>}
      <button onClick={() => void openUrl("https://platform.openai.com/usage")} className="mt-auto flex w-fit items-center gap-1 pt-1 text-[11.5px] text-accent hover:underline">Uso en OpenAI <ExternalLink size={10} /></button>
    </div>
  );
}

/** Bottom-bar usage chip; hover shows the usage of every signed-in account side by side. */
export function UsageChip() {
  // The active chat's engine (each chat can use its own), else the default from Ajustes — only for the chip label.
  const project = useLibrary((s) => s.current);
  const activeId = useUi((s) => (project ? s.activeThread[project] : undefined));
  const chatEngine = useChats((s) => (activeId ? s.threads[activeId]?.engine : undefined));
  const defaultEngine = useSettings((s) => s.engine);
  const engines = useEngines();
  const engine = engines.loaded
    ? pickEngine(chatEngine, defaultEngine, Object.fromEntries(Object.entries(engines.byEngine).map(([k, v]) => [k, !!v?.ready])))
    : chatEngine ?? defaultEngine;
  const claudeLimits = useClaudeLimits((s) => s.limits);
  // Signed-in accounts (not API keys): ChatGPT via Codex, and the Claude account.
  const codexReady = !!engines.byEngine.codex?.ready;
  const claudeReady = !!engines.byEngine.claude?.ready;
  // Claude Code reports usage with every turn: 5-hour window and weekly window.
  const claudeBars: LimitWindow[] = claudeLimits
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
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = () => { if (closeTimer.current) clearTimeout(closeTimer.current); closeTimer.current = null; };
  const show = () => { cancelClose(); setOpen(true); };
  const hide = () => { cancelClose(); closeTimer.current = setTimeout(() => setOpen(false), 250); };
  useEffect(() => cancelClose, []);
  useOverlay(open, popover);
  // Poll Codex usage whenever the ChatGPT account is signed in, so it shows even when Claude is active.
  useEffect(() => {
    if (!isTauri || !codexReady) return;
    const current = startUsagePolling({ load: () => codex.limits(), onData: setLimits, onRefreshing: setRefreshing });
    poll.current = current;
    return () => { current.stop(); poll.current = null; };
  }, [busyCount, codexReady]);
  const [note, setNote] = useState<string | null>(null);
  const refresh = async () => {
    const before = limits?.updatedAt;
    await (poll.current?.refresh() ?? Promise.resolve());
    setNote(before && useLimitsRef.current?.updatedAt === before ? "Sin datos nuevos: Codex actualiza el consumo al responder tu próximo mensaje." : null);
  };

  // Chip label uses the active account's usage — only once it's live this session.
  const activeBar = engine === "codex" ? (fresh(limits?.updatedAt) ? limits?.primary : undefined) : isClaudeEngine(engine) ? (fresh(claudeLimits?.updatedAt) ? claudeBars[0] : undefined) : undefined;
  const label = engine === "codex"
    ? (activeBar ? `${limits?.plan ? `${limits.plan[0]!.toUpperCase()}${limits.plan.slice(1)} · ` : ""}${Math.round(activeBar.usedPercent)} %` : "ChatGPT")
    : isClaudeEngine(engine) ? (activeBar ? `Claude · ${Math.round(activeBar.usedPercent)} %` : "Claude") : "Consumo";

  const count = (claudeReady ? 1 : 0) + (codexReady ? 1 : 0);

  return (
    <div className="relative" onMouseEnter={show} onMouseLeave={hide}>
      <button type="button" onClick={() => setOpen(!open)} className="flex h-5 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-faint hover:bg-surface-2 hover:text-fg-2">
        <Gauge size={11} />
        <span>{label}</span>
        {activeBar && <span className="h-1 w-8 overflow-hidden rounded-full bg-surface-2"><span className={cn("block h-full", tone(activeBar.usedPercent))} style={{ width: `${activeBar.usedPercent}%` }} /></span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={popover}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            transition={{ duration: 0.14 }}
            className={cn("absolute bottom-7 left-0 z-50 whitespace-nowrap rounded-xl bg-surface/95 p-3.5 font-sans tracking-normal shadow-pop backdrop-blur-xl", count >= 2 ? "w-[38rem]" : "w-80")}
          >
            <span aria-hidden className="absolute inset-x-0 -bottom-3 h-3" />
            <div className="mb-3 text-[12.5px] font-semibold text-fg">Consumo</div>
            {count === 0 ? (
              <div className="flex flex-col items-center gap-2 py-6 text-center">
                <Gauge size={22} className="text-faint" />
                <p className="whitespace-normal text-[12px] text-muted">No hay cuentas iniciadas.<br />Inicia sesión en ChatGPT o Claude (Ajustes → Cuentas) para ver el consumo.</p>
              </div>
            ) : (
              <div className="flex gap-4">
                {claudeReady && <ClaudeColumn bars={claudeBars} updatedAt={claudeLimits?.updatedAt} />}
                {claudeReady && codexReady && <div className="w-px shrink-0 bg-line-soft" />}
                {codexReady && <CodexColumn limits={limits} refreshing={refreshing} note={note} onRefresh={() => void refresh()} />}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
