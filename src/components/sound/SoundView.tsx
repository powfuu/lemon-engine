/** Sounds tab: a library of AI-generated tracks, each with its own chat, a waveform editor and part assignment. */
import { useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Loader2, Music, Plus, Trash2 } from "lucide-react";
import { ChatView } from "../chat/ChatView";
import { importSounds, loadSounds, selectSound, soundChat, trashSound, useSounds } from "../../features/sound/sound";
import { keyOf, soundDir, type SoundEntry } from "../../features/sound/spec";
import { dropZone, endDrag, projectFile, startDrag, toAgent } from "../../features/studio/transfers";
import { useChats } from "../../features/chat/chatStore";
import { useSplit } from "../../hooks/useResize";
import { confirmDialog } from "../ui/ConfirmDialog";
import { cn } from "../../lib/cn";
import { WaveEditor } from "./WaveEditor";
import { NewSoundDialog } from "./NewSoundDialog";

const NONE: SoundEntry[] = [];

export function SoundView({ root }: { root: string }) {
  const items = useSounds((s) => s.items[root]) ?? NONE;
  const picked = useSounds((s) => s.selected[root]);
  const [creating, setCreating] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const entry = items.find((e) => e.slug === picked) ?? items[0];

  useEffect(() => {
    const look = () => void loadSounds(root).then(() => setLoaded(true), () => undefined);
    look();
    const t = window.setInterval(() => { if (!document.hidden) void loadSounds(root).catch(() => undefined); }, 2000);
    return () => window.clearInterval(t);
  }, [root]);

  const remove = async (e: SoundEntry) => {
    if (await confirmDialog({ title: `Borrar «${e.meta.title || e.slug}»`, message: `${soundDir(e.slug)} se eliminará junto a su chat.`, okLabel: "Borrar", danger: true })) await trashSound(root, e.slug);
  };

  return (
    <div data-resize-hold className="absolute inset-0 flex min-h-0 flex-col" {...dropZone((its) => importSounds(root, its))}>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-52 shrink-0 flex-col border-r border-line bg-bg-2">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3">
            <span className="text-[12.5px] font-semibold text-fg">Sonidos</span>
            <button onClick={() => setCreating(true)} className="flex h-6 items-center gap-1 rounded-md bg-surface-2 px-2 text-[11.5px] text-fg hover:bg-line"><Plus size={12} /> Nuevo</button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            {items.map((e) => (
              <button key={e.slug} draggable onClick={() => selectSound(root, e.slug)}
                onDragStart={(ev) => startDrag(ev, projectFile(root, { path: `${soundDir(e.slug)}/${e.meta.file}`, size: 0 }))} onDragEnd={endDrag}
                aria-current={e.slug === entry?.slug}
                className={cn("group flex w-full cursor-grab items-center gap-2.5 px-2.5 py-1.5 text-left", e.slug === entry?.slug ? "bg-accent/12" : "hover:bg-surface-2")}>
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-surface text-accent"><Music size={14} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] text-fg">{e.meta.title || e.slug}</span>
                  <span className="block truncate text-[11px] text-faint">{e.meta.loop ? "con bucle" : e.meta.part ? `→ ${e.meta.part}` : "pista"}</span>
                </span>
                <span onClick={(ev) => { ev.stopPropagation(); void remove(e); }} className="shrink-0 rounded p-1 text-faint opacity-0 hover:bg-line hover:text-fg group-hover:opacity-100"><Trash2 size={12} /></span>
              </button>
            ))}
          </div>
        </aside>

        {entry ? <Detail key={entry.slug} root={root} entry={entry} /> : loaded && (
          <div className="grid flex-1 place-items-center p-8 text-center">
            <div className="max-w-sm">
              <Music size={26} className="mx-auto text-accent" />
              <h2 className="mt-3 text-[15px] font-semibold text-fg">Crea tu primera pista</h2>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">Describe una música o efecto y el agente lo genera, o <span className="text-fg-2">arrastra aquí un audio</span> para importarlo. Luego lo reproduces, editas por tramos y le marcas el bucle.</p>
              <button onClick={() => setCreating(true)} className="btn-primary mt-4 h-8 rounded-md px-4 text-[12.5px]">Nuevo sonido</button>
            </div>
          </div>
        )}
      </div>
      <AnimatePresence>{creating && <NewSoundDialog root={root} onClose={() => setCreating(false)} />}</AnimatePresence>
    </div>
  );
}

function Detail({ root, entry }: { root: string; entry: SoundEntry }) {
  const width = useSounds((s) => s.sideWidth);
  const chatId = useSounds((s) => s.chats[keyOf(root, entry.slug)]);
  const busy = useChats((s) => !!(chatId && s.threads[chatId]?.busy));
  const ready = useChats((s) => !!(chatId && s.threads[chatId]?.model));
  useEffect(() => { if (!ready) soundChat(root, entry.slug); }, [root, entry.slug, ready]);
  const resize = useSplit("x", width, 300, 640, -1, (sideWidth) => useSounds.setState({ sideWidth }));

  return (
    <>
      <section className="@container flex min-w-0 flex-1 flex-col">
        <div className="flex h-10 shrink-0 items-center border-b border-line px-3 text-[13px] font-medium text-fg">{entry.meta.title || entry.slug}</div>
        <div className="min-h-0 flex-1 overflow-auto">
          <WaveEditor root={root} entry={entry} />
        </div>
      </section>
      <div role="separator" aria-orientation="vertical" onPointerDown={resize} className="relative z-10 -mr-1.5 w-1.5 shrink-0 cursor-col-resize hover:bg-accent/60" />
      {/* The track's own chat — drop a track here to hand it to the agent. */}
      <aside style={{ width }} className="flex max-w-[50%] shrink-0 flex-col border-l border-line bg-bg-2" {...(chatId ? dropZone((its) => toAgent(its, chatId)) : {})}>
        <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-3 text-[12.5px] font-semibold text-fg">
          Chat {busy && <span className="flex items-center gap-1.5 font-normal text-muted"><Loader2 size={11} className="animate-spin text-accent" /> Generando…</span>}
        </div>
        <div className="min-h-0 flex-1">{ready && chatId ? <ChatView key={chatId} id={chatId} /> : <div className="grid h-full place-items-center text-[12px] text-faint">Preparando el chat…</div>}</div>
      </aside>
    </>
  );
}
