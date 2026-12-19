import { Loader2, Plus, Target, X } from "lucide-react";
import { useState } from "react";
import { useChats } from "../../features/chat/chatStore";
import { newSession } from "../../features/chat/activeThread";
import { sessionsOf } from "../../features/chat/sessions";
import { useUi } from "../../stores/uiStore";
import { confirmDialog } from "../ui/ConfirmDialog";
import { cn } from "../../lib/cn";

/** Parallel sessions of the active chat: each one is an independent agent with its own job. */
export function SessionTabs({ path, id }: { path: string; id: string }) {
  const threads = useChats((s) => s.threads);
  const me = threads[id];
  const [editing, setEditing] = useState<string | null>(null);
  if (!me) return null;
  const sessions = sessionsOf(threads, me);
  const { rename, setFocus, remove, stop } = useChats.getState();

  const close = async (sid: string) => {
    const t = threads[sid];
    if (!t) return;
    if (t.busy) {
      const ok = await confirmDialog({ title: "Cerrar sesión en curso", message: `«${t.title}» está trabajando. Se detendrá y se cerrará.`, okLabel: "Detener y cerrar" });
      if (!ok) return;
      stop(sid);
    }
    const rest = sessions.filter((s) => s.id !== sid);
    if (sid === id && rest.length) useUi.getState().setThread(path, rest[rest.length - 1]!.id);
    remove(sid);
  };

  return (
    <div className="shrink-0 border-b border-line-soft">
      <div className="no-scrollbar flex items-center gap-1 overflow-x-auto px-2 py-1.5">
        {sessions.map((s) => (
          <div
            key={s.id}
            onClick={() => useUi.getState().setThread(path, s.id)}
            onDoubleClick={() => setEditing(s.id)}
            title={s.focus ? `Se encarga de: ${s.focus}` : "Doble clic para renombrar"}
            className={cn("group flex h-7 max-w-44 shrink-0 cursor-default items-center gap-1.5 rounded-lg pl-2 pr-1 text-[12px] transition-colors", s.id === id ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface hover:text-fg-2")}
          >
            {s.busy ? <Loader2 size={11} className="shrink-0 animate-spin text-accent" /> : <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", s.id === id ? "bg-accent" : "bg-faint")} />}
            {editing === s.id ? (
              <input
                autoFocus
                defaultValue={s.title}
                onBlur={(e) => { rename(s.id, e.target.value); setEditing(null); }}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setEditing(null); }}
                className="w-24 bg-transparent text-[12px] text-fg outline-none"
              />
            ) : (
              <span className="truncate">{s.title}</span>
            )}
            {sessions.length > 1 && (
              <button title="Cerrar sesión" onClick={(e) => { e.stopPropagation(); void close(s.id); }} className="grid h-4 w-4 shrink-0 place-items-center rounded text-faint opacity-0 hover:text-fg group-hover:opacity-100">
                <X size={10} />
              </button>
            )}
          </div>
        ))}
        <button onClick={() => newSession(path)} title="Añadir una sesión en paralelo a este chat" className="flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11.5px] text-faint hover:bg-surface hover:text-fg-2">
          <Plus size={12} /> Sesión
        </button>
      </div>
      {sessions.length > 1 && (
        <label className="flex items-center gap-2 px-3 pb-2 text-[11.5px] text-muted">
          <Target size={12} className="shrink-0 text-faint" />
          <span className="shrink-0">Se encarga de</span>
          <input
            key={id}
            defaultValue={me.focus ?? ""}
            onBlur={(e) => setFocus(id, e.target.value.trim())}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            placeholder="ej.: UI del inventario (las otras sesiones no la tocarán)"
            className="min-w-0 flex-1 rounded-md bg-transparent px-1.5 py-0.5 text-fg outline-none placeholder:text-faint focus:bg-bg/60"
          />
        </label>
      )}
    </div>
  );
}
