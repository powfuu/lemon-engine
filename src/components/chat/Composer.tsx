import { effortOptions } from "../../features/chat/effort";
import { useCodexStatus } from "../../features/chat/codexStatus";
import { AttachButton, pasteFiles } from "../ui/AttachButton";
import { local, toAgent } from "../../features/studio/transfers";
import { AttachmentPreview } from "./AttachmentPreview";
import { Gauge, PlugZap, TriangleAlert, Zap, ArrowUp, ListOrdered, ListPlus, Pencil, Square, X, SendHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { sendParallel } from "../../features/chat/activeThread";
import { ASSISTANTS, findAgent } from "../../features/agents/seed";
import { resolveModel } from "../../features/agents/roles";
import { useSettings } from "../../stores/settingsStore";
import { ClaudeModelPicker, CodexModelPicker, ModelPicker } from "./ModelPickers";
import { historyStep } from "../../features/chat/history";
import { useChats, type Draft } from "../../features/chat/chatStore";
import { Select } from "../ui/Select";
import { ENGINES, ENGINE_ORDER, isClaude, pickEngine } from "../../features/chat/engine";
import { useEngines } from "../../features/chat/engines";
import { ENGINE_ICON } from "../settings/EngineSection";
import { useUi } from "../../stores/uiStore";
import { cn } from "../../lib/cn";
import type { Engine } from "../../features/chat/effort";


const EMPTY: Draft = { text: "", images: [] };
/** "Claude", "ChatGPT", "OpenAI · API key", "Claude · API key": the access shows only for keys. */
const engineName = (e: Engine) => (ENGINES[e].access === "token" ? `${ENGINES[e].label} · API key` : ENGINES[e].label);

export function Composer({ threadId }: { threadId: string }) {
  const draft = useChats((s) => s.drafts[threadId]) ?? EMPTY;
  const root = useChats((s) => s.threads[threadId]?.projectId ?? "");
  const agentId = useChats((s) => s.threads[threadId]?.agentId ?? "general");
  const busy = useChats((s) => !!s.threads[threadId]?.busy);
  const queue = useChats((s) => s.queues[threadId]) ?? [];
  const defaultEngine = useSettings((s) => s.engine);
  // Only connected assistants are offered; a chat whose own one got disconnected uses another.
  const engines = useEngines();
  useEffect(() => { if (!engines.loaded) void engines.refresh(); }, [engines.loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const ownEngine = useChats((s) => s.threads[threadId]?.engine);
  const connected = ENGINE_ORDER.filter((e) => engines.byEngine[e]?.ready);
  const engine = engines.loaded ? pickEngine(ownEngine, defaultEngine, Object.fromEntries(connected.map((e) => [e, true]))) : ownEngine ?? defaultEngine;
  const noEngine = engines.loaded && !connected.length;
  const lostEngine = engines.loaded && !noEngine && ownEngine && ownEngine !== engine ? ownEngine : null;
  const models = useSettings((s) => s.models);
  const agent = findAgent(agentId);
  const codexModel = useSettings((s) => s.codexModel);
  const claudeModel = useSettings((s) => s.claudeModel);
  const claudeModels = useSettings((s) => s.claudeModels);
  const status = useCodexStatus((s) => s.status);
  const saved = useChats((s) => s.threads[threadId]?.efforts);
  const effort = effortOptions(engine, engine === "codex" ? codexModel : isClaude(engine) ? claudeModels[agent.role] || claudeModel : resolveModel(agent, models), agentId, status, saved);
  // Your earlier messages in this conversation (oldest → newest) for ↑/↓ recall.
  const past = useChats((s) => s.threads[threadId]?.messages)?.flatMap((m) => (m.kind === "user" && m.text.trim() ? [m.text] : [])) ?? [];
  const hist = useRef({ index: -1, draft: "" });
  const ref = useRef<HTMLTextAreaElement>(null);
  const { setDraft, setAgent, send, stop, unqueue } = useChats.getState();

  const addFiles = (files: File[]) => toAgent(files.map(local), threadId);
  // While busy: queue (default) or "Enviar ya" in a parallel session with the chosen agent.
  const [direct, setDirect] = useState(() => localStorage.getItem("lemon.sendDirect") === "1");
  const [parallelAgent, setParallelAgent] = useState(agentId);
  useEffect(() => { if (!busy) setParallelAgent(agentId); }, [busy, agentId]);
  const toggleDirect = () => setDirect((v) => { localStorage.setItem("lemon.sendDirect", v ? "0" : "1"); return !v; });
  const submit = () => {
    if (busy && direct) sendParallel(threadId, parallelAgent, draft.text, draft.images);
    else void send(threadId, draft.text, draft.images);
  };
  const hasText = draft.text.trim().length > 0 || draft.images.length > 0;
  const canSend = hasText && !noEngine;

  return (
    <div className="shrink-0 px-3 pb-3 pt-2">
      {queue.length > 0 && (
        <div className="mb-2 flex flex-col gap-1">
          <div className="flex items-center gap-1.5 px-1 text-[11px] text-faint"><ListOrdered size={12} /> En cola · se enviarán al terminar</div>
          {queue.map((q, i) => (
            <div key={q.id} className="group flex items-center gap-2 rounded-xl bg-surface/70 px-3 py-2 text-[12.5px] text-fg-2">
              <span className="font-mono text-[10.5px] text-faint">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{q.text || `${q.images.length} adjunto(s)`}</span>
              <span className="shrink-0 text-xs text-muted">{q.choice.fast && "⚡ "}{q.choice.effort ?? "Auto"}</span>
              {q.images.length > 0 && <span className="text-[11px] text-faint">+{q.images.length}</span>}
              <button type="button" title="Editar" onClick={() => unqueue(threadId, q.id, true)} className="grid h-6 w-6 place-items-center rounded-md text-muted opacity-0 hover:bg-surface-2 hover:text-fg group-hover:opacity-100"><Pencil size={12} /></button>
              <button type="button" title="Quitar de la cola" onClick={() => unqueue(threadId, q.id)} className="grid h-6 w-6 place-items-center rounded-md text-muted opacity-0 hover:bg-surface-2 hover:text-error group-hover:opacity-100"><X size={12} /></button>
            </div>
          ))}
        </div>
      )}
      {noEngine && (
        <div className="mb-2 flex items-center gap-3 rounded-xl bg-surface/70 px-3 py-2.5 text-[12.5px]">
          <PlugZap size={16} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 text-fg-2">Conecta un asistente para empezar: tu cuenta de ChatGPT o de Claude, o una API key.</span>
          <button type="button" onClick={() => useUi.getState().setSettingsOpen(true)} className="btn-primary h-7 shrink-0 whitespace-nowrap rounded-md px-3 text-[12px]">Conectar</button>
        </div>
      )}
      {lostEngine && (
        <div className="mb-2 flex items-center gap-2 px-1 text-[11.5px] text-warning">
          <TriangleAlert size={12} className="shrink-0" />
          <span className="min-w-0 flex-1">{engineName(lostEngine)} no está conectado ({engines.byEngine[lostEngine]?.detail?.toLowerCase() ?? "sin conexión"}). Este chat usa {engineName(engine)}.</span>
          <button type="button" onClick={() => useUi.getState().setSettingsOpen(true)} className="shrink-0 whitespace-nowrap underline hover:text-fg">Reconectar</button>
        </div>
      )}
      <div className="lemon-composer rounded-[18px] bg-surface transition-colors focus-within:bg-surface-2/70">
        {draft.images.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {draft.images.map((u, i) => (
              <div key={i} className="group relative">
                <AttachmentPreview src={u} root={root} className={u.startsWith("media:video") || u.startsWith("media:audio") ? "" : "h-14 w-14 rounded-md bg-surface-2/60 object-cover"} />
                <button
                  type="button"
                  aria-label="Quitar adjunto"
                  onClick={() => setDraft(threadId, { ...draft, images: draft.images.filter((_, j) => j !== i) })}
                  className="absolute -right-1.5 -top-1.5 grid h-4 w-4 place-items-center rounded-full bg-bg text-muted hover:text-fg"
                >
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          data-composer={threadId}
          ref={ref}
          value={draft.text}
          rows={2}
          aria-label="Mensaje para el asistente"
          placeholder={busy ? (direct ? "Se enviará ya, en una sesión en paralelo…" : "Escribe otro mensaje para la cola…") : "Describe qué quieres hacer en el juego…"}
          aria-description="Enter para enviar, Mayús y Enter para una nueva línea, flecha arriba para ver mensajes anteriores"
          onChange={(e) => { hist.current = { index: -1, draft: "" }; setDraft(threadId, { ...draft, text: e.target.value }); }}
          onPaste={(e) => pasteFiles(e, addFiles)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && canSend) {
              e.preventDefault();
              hist.current = { index: -1, draft: "" };
              submit();
              return;
            }
            // ↑ on the first line / ↓ on the last line move through history (like a terminal).
            if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
              const el = e.currentTarget;
              const before = el.value.slice(0, el.selectionStart);
              const after = el.value.slice(el.selectionEnd);
              if (e.key === "ArrowUp" ? before.includes("\n") : after.includes("\n")) return;
              const next = historyStep(past, hist.current, e.key === "ArrowUp" ? "up" : "down", draft.text);
              hist.current = { index: next.index, draft: next.draft };
              if (next.text === undefined) return;
              e.preventDefault();
              setDraft(threadId, { ...draft, text: next.text });
              requestAnimationFrame(() => { const t = ref.current; if (t) t.setSelectionRange(t.value.length, t.value.length); });
            }
          }}
          className="block w-full resize-none bg-transparent px-3.5 pt-3 text-[13px] text-fg outline-none placeholder:text-faint disabled:opacity-60"
        />
        <div className="composer-bar">
          <AttachButton accept={addFiles} />
          <Select
            ariaLabel="Tipo de tarea"
            value={busy && direct ? parallelAgent : agentId}
            disabled={busy && !direct}
            options={ASSISTANTS.map((a) => ({ value: a.id, label: a.name }))}
            onChange={(v) => (busy ? setParallelAgent(v) : setAgent(threadId, v))}
            className="composer-agent"
          />
          <div className="composer-model">
            <Select
              ariaLabel="Motor del asistente"
              value={engine}
              disabled={busy || connected.length < 2}
              className="composer-engine"
              options={(connected.length ? connected : [engine]).map((e) => {
                const Icon = ENGINE_ICON[e];
                return { value: e, label: engineName(e), icon: <Icon size={13} />, hint: engines.byEngine[e]?.ready ? (ENGINES[e].access === "account" ? "Tu cuenta" : "API key") : "Sin conectar" };
              })}
              onChange={(v) => useChats.getState().setEngine(threadId, v as Engine)}
            />
            {engine === "codex" ? <CodexModelPicker /> : isClaude(engine) ? <ClaudeModelPicker role={agent.role} /> : <ModelPicker role={agent.role} current={resolveModel(agent, models)} />}
              <Select className="composer-effort" ariaLabel="Esfuerzo de razonamiento" value={effort.value}
                disabled={!effort.levels.length}
                options={[{ value: "", icon: <Gauge size={14} />, label: effort.fallback ? `Auto · ${effort.fallback}` : effort.levels.length || (engine === "codex" && !status) ? "Auto" : "No aplica", hint: "Predeterminado" },
                  ...effort.levels.map((value) => ({ value, label: value, icon: <Gauge size={14} /> }))]}
                onChange={(v) => useChats.getState().setEffort(threadId, effort.key, v)} />
          </div>
          {!isClaude(engine) && <button type="button" disabled={!effort.canFast} aria-pressed={!!effort.choice.fast}
            aria-label={effort.choice.fast ? "Velocidad rápida" : "Velocidad estándar"}
            title={!effort.canFast ? "Modo rápido no disponible para este modelo" : effort.choice.fast ? "Volver a velocidad estándar" : "Activar modo rápido · Mayor consumo de cuota o coste"}
            onClick={() => useChats.getState().setEffort(threadId, effort.speedKey, effort.choice.fast ? "default" : "fast")}
            className="flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-xs text-muted hover:bg-surface-2 aria-pressed:bg-amber-400/10 aria-pressed:text-amber-400 disabled:opacity-40">
            <Zap size={14} fill={effort.choice.fast ? "currentColor" : "none"} />
            <span className="composer-speed">{effort.choice.fast ? "Rápida" : "Estándar"}</span>
          </button>}
          <div className="ml-auto flex shrink-0 items-center gap-1">
          {busy && (
            <button type="button" role="switch" aria-checked={direct} onClick={toggleDirect}
              title={direct ? "Enviar ya: se ejecuta al momento en una sesión en paralelo con el agente elegido. Pulsa para volver a la cola." : "En cola: se enviará al terminar. Pulsa para enviarlo ya, en paralelo."}
              className={cn("group/direct flex h-7 shrink-0 select-none items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition-all",
                direct ? "border-accent/50 bg-accent/15 text-accent shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_12%,transparent)]" : "border-line text-muted hover:border-line hover:bg-surface-2 hover:text-fg-2")}>
              {direct ? <SendHorizontal size={12} /> : <ListOrdered size={12} />}
              {direct ? "Enviar ya" : "En cola"}
            </button>
          )}
          {busy && (
            <button type="button" title="Detener (Esc)" onClick={() => stop(threadId)} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-2 text-fg transition hover:bg-line">
              <Square size={11} fill="currentColor" />
            </button>
          )}
          {(!busy || hasText) && (
            <button type="button" aria-label={busy && !direct ? "Poner en cola" : "Enviar"} title={busy ? (direct ? "Enviar ya en una sesión en paralelo" : "Poner en cola") : "Enviar"} disabled={!canSend} onClick={submit} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-fg text-bg transition hover:opacity-90 disabled:bg-surface-2 disabled:text-faint">
              {busy && !direct ? <ListPlus size={14} /> : <ArrowUp size={14} />}
            </button>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
