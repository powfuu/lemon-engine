import { ArrowUp, ListOrdered, ListPlus, Lock, LockOpen, Pencil, ShieldCheck, Square, X } from "lucide-react";
import { useUi } from "../../stores/uiStore";
import { cn } from "../../lib/cn";
import { useRef, type ClipboardEvent, type DragEvent } from "react";
import { ASSISTANTS, findAgent } from "../../features/agents/seed";
import { resolveModel } from "../../features/agents/roles";
import { useSettings } from "../../stores/settingsStore";
import { CodexModelPicker, ModelPicker } from "./ModelPickers";
import { historyStep } from "../../features/chat/history";
import { useChats, type Draft } from "../../features/chat/chatStore";
import { toast } from "../../stores/toastStore";
import { Select } from "../ui/Select";

const MAX_IMAGES = 4;
const MAX_BYTES = 10 * 1024 * 1024;
const EMPTY: Draft = { text: "", images: [] };

const toDataUrl = (f: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(f);
  });

export function Composer({ threadId }: { threadId: string }) {
  const draft = useChats((s) => s.drafts[threadId]) ?? EMPTY;
  const agentId = useChats((s) => s.threads[threadId]?.agentId ?? "general");
  const busy = useChats((s) => !!s.threads[threadId]?.busy);
  const queue = useChats((s) => s.queues[threadId]) ?? [];
  const engine = useSettings((s) => s.engine);
  const models = useSettings((s) => s.models);
  const agent = findAgent(agentId);
  // Your earlier messages in this conversation (oldest → newest) for ↑/↓ recall.
  const past = useChats((s) => s.threads[threadId]?.messages)?.flatMap((m) => (m.kind === "user" && m.text.trim() ? [m.text] : [])) ?? [];
  const hist = useRef({ index: -1, draft: "" });
  const ref = useRef<HTMLTextAreaElement>(null);
  const { setDraft, setAgent, send, stop, unqueue, setAllowDesign } = useChats.getState();
  const allowDesign = useChats((s) => !!s.allowDesign[threadId]);

  const addFiles = async (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) return;
    const ok = imgs.filter((f) => f.size <= MAX_BYTES);
    if (ok.length < imgs.length) toast({ kind: "error", title: "Imagen demasiado grande (máx. 10 MB)" });
    const cur = useChats.getState().drafts[threadId] ?? EMPTY;
    const urls = await Promise.all(ok.slice(0, MAX_IMAGES - cur.images.length).map(toDataUrl));
    setDraft(threadId, { ...cur, images: [...cur.images, ...urls] });
  };
  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.some((f) => f.type.startsWith("image/"))) {
      e.preventDefault();
      void addFiles(files);
    }
  };
  const onDrop = (e: DragEvent) => {
    if (e.dataTransfer.files.length) {
      e.preventDefault();
      void addFiles([...e.dataTransfer.files]);
    }
  };
  const submit = () => void send(threadId, draft.text, draft.images);
  const hasText = draft.text.trim().length > 0 || draft.images.length > 0;
  const canSend = hasText;

  return (
    <div className="shrink-0 px-3 pb-3 pt-2" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      {queue.length > 0 && (
        <div className="mb-2 flex flex-col gap-1">
          <div className="flex items-center gap-1.5 px-1 text-[11px] text-faint"><ListOrdered size={12} /> En cola · se enviarán al terminar</div>
          {queue.map((q, i) => (
            <div key={q.id} className="group flex items-center gap-2 rounded-xl bg-surface/70 px-3 py-2 text-[12.5px] text-fg-2">
              <span className="font-mono text-[10.5px] text-faint">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{q.text || `${q.images.length} imagen(es)`}</span>
              {q.images.length > 0 && <span className="text-[11px] text-faint">+{q.images.length} img</span>}
              <button type="button" title="Editar" onClick={() => unqueue(threadId, q.id, true)} className="grid h-6 w-6 place-items-center rounded-md text-muted opacity-0 hover:bg-surface-2 hover:text-fg group-hover:opacity-100"><Pencil size={12} /></button>
              <button type="button" title="Quitar de la cola" onClick={() => unqueue(threadId, q.id)} className="grid h-6 w-6 place-items-center rounded-md text-muted opacity-0 hover:bg-surface-2 hover:text-error group-hover:opacity-100"><X size={12} /></button>
            </div>
          ))}
        </div>
      )}
      <div className="rounded-[20px] bg-surface transition-colors focus-within:bg-surface-2/70">
        {draft.images.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {draft.images.map((u, i) => (
              <div key={i} className="group relative">
                <img src={u} alt={`Adjunto ${i + 1}`} className="h-14 w-14 rounded-md object-cover bg-surface-2/60" />
                <button
                  type="button"
                  aria-label="Quitar imagen"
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
          ref={ref}
          value={draft.text}
          rows={3}
          aria-label="Mensaje para el asistente"
          placeholder={busy ? "Escribe el siguiente mensaje: se enviará cuando termine (Enter para poner en cola)" : "Describe qué quieres hacer en el juego (Enter envía · Shift+Enter nueva línea · ↑ mensajes anteriores)"}
          onChange={(e) => { hist.current = { index: -1, draft: "" }; setDraft(threadId, { ...draft, text: e.target.value }); }}
          onPaste={onPaste}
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
          className="block w-full resize-none bg-transparent px-3 pt-3 text-[13px] text-fg outline-none placeholder:text-faint disabled:opacity-60"
        />
        <div className="flex items-center gap-1.5 px-2 pb-2">
          <Select
            ariaLabel="Tipo de tarea"
            value={agentId}
            disabled={busy}
            options={ASSISTANTS.map((a) => ({ value: a.id, label: a.name }))}
            onChange={(v) => setAgent(threadId, v)}
            className="w-32"
          />
          {engine === "codex" ? <CodexModelPicker /> : <ModelPicker role={agent.role} current={resolveModel(agent, models)} />}
          <button
            type="button"
            onClick={() => setAllowDesign(threadId, !allowDesign)}
            title={allowDesign ? "El próximo mensaje podrá cambiar el diseño y los archivos protegidos" : "Diseño protegido: pulsa para permitir cambios solo en el próximo mensaje"}
            className={cn("flex h-7 items-center gap-1.5 rounded-lg px-2 text-[11.5px] transition-colors", allowDesign ? "bg-warning/15 text-warning" : "text-faint hover:bg-surface-2 hover:text-fg-2")}
          >
            {allowDesign ? <LockOpen size={12} /> : <Lock size={12} />}
            {allowDesign ? "Diseño editable (1 mensaje)" : "Diseño protegido"}
          </button>
          <button type="button" title="Reglas y presets del agente para este proyecto" onClick={() => useUi.setState({ agentConfigOpen: true })} className="grid h-7 w-7 place-items-center rounded-lg text-faint hover:bg-surface-2 hover:text-fg-2"><ShieldCheck size={13} /></button>
          <div className="flex-1" />
          {busy && (
            <button type="button" title="Detener (Esc)" onClick={() => stop(threadId)} className="grid h-8 w-8 place-items-center rounded-full bg-surface-2 text-fg transition hover:bg-line">
              <Square size={11} fill="currentColor" />
            </button>
          )}
          {(!busy || hasText) && (
            <button type="button" aria-label={busy ? "Poner en cola" : "Enviar"} title={busy ? "Poner en cola" : "Enviar"} disabled={!canSend} onClick={submit} className="grid h-8 w-8 place-items-center rounded-full bg-fg text-bg transition hover:opacity-90 disabled:bg-surface-2 disabled:text-faint">
              {busy ? <ListPlus size={14} /> : <ArrowUp size={14} />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
