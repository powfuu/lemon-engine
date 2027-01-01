import { AnimatePresence, motion } from "framer-motion";
import { History, PanelRightClose, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { isMac, modKey } from "../../lib/platform";
import { useEffect, useMemo, useState } from "react";
import { useChats } from "../../features/chat/chatStore";
import { ensureThread, newThread } from "../../features/chat/activeThread";
import { isDockChat } from "../../features/chat/sessions";
import { findAgent } from "../../features/agents/seed";
import { useUi } from "../../stores/uiStore";
import { cn } from "../../lib/cn";
import { ChatView } from "./ChatView";
import { SessionTabs } from "./SessionTabs";

const ago = (t?: number) => {
  if (!t) return "";
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "ahora";
  if (m < 60) return `hace ${m} min`;
  if (m < 1440) return `hace ${Math.round(m / 60)} h`;
  return new Date(t).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
};

/** Conversation list for the open project: search, switch, rename, delete. */
function Conversations({ path, active, onPick }: { path: string; active?: string; onPick: () => void }) {
  const threads = useChats((s) => s.threads);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<string>();
  const list = useMemo(
    () =>
      Object.values(threads)
        .filter((t) => t.projectId === path && isDockChat(t) && t.title.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
    [threads, path, q],
  );
  const pick = (id: string) => { useUi.getState().setThread(path, id); onPick(); };
  const remove = (id: string) => {
    useChats.getState().remove(id);
    if (id === active) ensureThread(path);
  };
  return (
    <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.12 }} className="absolute inset-0 z-10 flex flex-col bg-bg-2">
      <div className="p-2">
        <label className="flex h-8 items-center gap-2 rounded-md bg-bg px-2.5 focus-within:ring-1 focus-within:ring-accent">
          <Search size={13} className="text-faint" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar conversaciones" className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-faint" />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        {list.map((t) => {
          const last = [...t.messages].reverse().find((m) => m.kind === "assistant" || m.kind === "user");
          return (
            <div key={t.id} className={cn("group flex items-start gap-2 rounded-md px-2.5 py-2", t.id === active ? "bg-surface-2" : "hover:bg-surface")}>
              <button onClick={() => pick(t.id)} className="min-w-0 flex-1 text-left">
                {editing === t.id ? (
                  <input
                    autoFocus
                    defaultValue={t.title}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => { useChats.getState().rename(t.id, e.target.value); setEditing(undefined); }}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur(); }}
                    className="w-full rounded bg-bg px-1.5 py-0.5 text-[12.5px] text-fg outline-none ring-1 ring-accent"
                  />
                ) : (
                  <div className="flex items-center gap-1.5">
                    {t.busy && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent" />}
                    <span className="truncate text-[12.5px] font-medium text-fg">{t.title}</span>
                  </div>
                )}
                <div className="mt-0.5 flex gap-1.5 text-[11px] text-faint">
                  <span className="shrink-0">{findAgent(t.agentId).name}</span>
                  <span>·</span>
                  <span className="shrink-0">{ago(t.updatedAt)}</span>
                </div>
                {last && "text" in last && <div className="mt-0.5 line-clamp-1 text-[11.5px] text-muted">{last.text}</div>}
              </button>
              <div className="flex shrink-0 gap-0.5 opacity-0 group-hover:opacity-100">
                <button onClick={() => setEditing(t.id)} title="Renombrar" className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"><Pencil size={12} /></button>
                <button onClick={() => remove(t.id)} title="Eliminar" className="rounded p-1 text-muted hover:bg-surface-2 hover:text-error"><Trash2 size={12} /></button>
              </div>
            </div>
          );
        })}
        {!list.length && <div className="px-3 py-6 text-center text-[12px] text-faint">Sin conversaciones</div>}
      </div>
    </motion.div>
  );
}

/** Right dock: the project's AI assistant, with several conversations per project. */
export function AssistantDock({ path }: { path: string }) {
  const id = useUi((s) => s.activeThread[path]);
  const thread = useChats((s) => { const t = id ? s.threads[id] : undefined; return t && isDockChat(t) ? t.title : undefined; });
  const busy = useChats((s) => (id ? !!s.threads[id]?.busy : false));
  const count = useChats((s) => Object.values(s.threads).filter((t) => t.projectId === path && isDockChat(t)).length);
  const [history, setHistory] = useState(false);
  useEffect(() => { if (thread === undefined) ensureThread(path); }, [thread, path]);

  return (
    <section className="flex h-full min-w-0 flex-col bg-bg-2">
      <header className="flex h-10 shrink-0 items-center gap-1 border-b border-line bg-surface pl-3 pr-1.5">
        <div className="flex min-w-0 flex-1 items-center">
          {!history && (
            // Still while idle; a soft, slow halo only while the assistant is working.
            <span className="relative mr-2.5 flex size-2 shrink-0" aria-hidden title={busy ? "Trabajando…" : undefined}>
              {busy && <span className="lemon-breathe absolute inset-0 rounded-full bg-accent" />}
              <span className="relative size-2 rounded-full bg-accent" />
            </span>
          )}
          <div className="truncate text-[12.5px] font-semibold text-fg">{history ? "Conversaciones" : thread ?? "Asistente"}</div>
        </div>
        
        <button onClick={() => setHistory(!history)} title="Conversaciones" className={cn("flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px]", history ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2 hover:text-fg")}>
          <History size={13} /> {count}
        </button>
        <button onClick={() => { newThread(path); setHistory(false); }} title="Nuevo chat" className="flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted hover:bg-surface-2 hover:text-fg">
          <Plus size={13} /> Nueva
        </button>
        <button onClick={() => useUi.getState().set({ rightOpen: false })} title={`Ocultar asistente (${modKey}${isMac ? "⌥" : "+Alt+"}B)`} aria-label="Ocultar asistente" className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
          <PanelRightClose size={14} />
        </button>
      </header>
      {id && thread !== undefined && !history && <SessionTabs path={path} id={id} />}
      <div className="relative min-h-0 flex-1">
        {id && thread !== undefined && <div className="absolute inset-0"><ChatView id={id} /></div>}
        <AnimatePresence>{history && <Conversations path={path} active={id} onPick={() => setHistory(false)} />}</AnimatePresence>
      </div>
    </section>
  );
}
