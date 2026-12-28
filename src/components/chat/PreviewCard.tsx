import { Check, Clapperboard, Download, FolderOpen, Loader2, Maximize2, MessageSquarePlus, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useChats, type ChatMessage } from "../../features/chat/chatStore";
import { mimeFor } from "../../features/studio/media";
import { previews, type PreviewMedia } from "../../services/previews";
import { toast } from "../../stores/toastStore";
import { FullscreenMedia } from "../ui/FullscreenMedia";

type PreviewMsg = Extract<ChatMessage, { kind: "preview" }>;

const sizeLabel = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

/** A preview file as a blob: URL (videos can be large, and blob URLs play everywhere, also on Mac). */
function useBlobUrl(root: string, dir: string, m: PreviewMedia) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    setUrl(null);
    setError(null);
    void previews.read(root, dir, m.name).then(
      (buf) => {
        if (!live) return;
        made = URL.createObjectURL(new Blob([buf], { type: m.kind === "video" ? (m.name.toLowerCase().endsWith(".webm") ? "video/webm" : "video/mp4") : mimeFor(m.name) }));
        setUrl(made);
      },
      (e) => live && setError(String(e)),
    );
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [root, dir, m.name, m.kind]);
  return { url, error };
}

function Media({ root, dir, m }: { root: string; dir: string; m: PreviewMedia }) {
  const { url, error } = useBlobUrl(root, dir, m);
  const [full, setFull] = useState(false);
  if (error) return <div className="rounded-lg bg-surface-2 px-3 py-2 text-[12px] text-error">No se pudo abrir {m.name}: {error}</div>;
  if (!url) return <div className="aspect-video w-full animate-pulse rounded-lg bg-surface-2" />;
  return (
    <figure className="group relative overflow-hidden rounded-lg bg-black/40">
      {full && <FullscreenMedia src={url} name={m.name} onClose={() => setFull(false)} />}
      {m.kind === "video"
        ? <video src={url} controls autoPlay loop muted playsInline className="max-h-[60vh] w-full bg-black object-contain" />
        : <img src={url} alt={m.name} onClick={() => setFull(true)} className="max-h-[60vh] w-full cursor-zoom-in object-contain" />}
      <figcaption className="flex items-center gap-2 border-t border-line-soft bg-surface px-2.5 py-1 text-[11px] text-muted">
        <span className="min-w-0 flex-1 truncate font-mono">{m.name}</span>
        <span className="text-faint">{sizeLabel(m.bytes)}</span>
        {m.kind === "image" && <button onClick={() => setFull(true)} title="Ver a pantalla completa" className="rounded p-0.5 hover:text-fg"><Maximize2 size={12} /></button>}
      </figcaption>
    </figure>
  );
}

/** The agent's result, like Codex: watch what it made, then import it into the project or ask for changes. */
export function PreviewCard({ m, threadId }: { m: PreviewMsg; threadId: string }) {
  const [busy, setBusy] = useState(false);
  const imported = m.imported;
  const doImport = async () => {
    setBusy(true);
    try {
      const done = await previews.import(m.root, m.dir);
      useChats.setState((s) => {
        const t = s.threads[threadId];
        if (!t) return s;
        return { threads: { ...s.threads, [threadId]: { ...t, messages: t.messages.map((x) => (x.id === m.id && x.kind === "preview" ? { ...x, imported: done } : x)) } } };
      });
      toast({ kind: "success", title: `Importado al proyecto`, detail: done.length === 1 ? done[0] : `${done.length} archivos` });
    } catch (e) {
      toast({ kind: "error", title: "No se pudo importar", detail: String(e) });
    } finally {
      setBusy(false);
    }
  };
  const askChanges = () => {
    const d = useChats.getState().drafts[threadId] ?? { text: "", images: [] };
    useChats.getState().setDraft(threadId, { ...d, text: d.text || "Cambios en el resultado: " });
    window.setTimeout(() => {
      const el = document.querySelector<HTMLTextAreaElement>(`textarea[data-composer="${CSS.escape(threadId)}"]`);
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    }, 0);
  };
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface/60">
      <div className="flex items-center gap-2 border-b border-line-soft px-3 py-2 text-[12.5px]">
        <Clapperboard size={14} className="text-accent" />
        <span className="font-medium text-fg">Resultado del agente</span>
        <span className="text-faint">{m.media.length ? `${m.media.length} vista${m.media.length === 1 ? "" : "s"} previa${m.media.length === 1 ? "" : "s"}` : "sin vista previa"}</span>
        <div className="flex-1" />
        <button onClick={() => void previews.reveal(m.root, m.dir).catch((e) => toast({ kind: "error", title: "No se pudo abrir la carpeta", detail: String(e) }))} title="Abrir la carpeta del resultado" className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"><FolderOpen size={13} /></button>
      </div>
      {m.media.length > 0 && <div className="flex flex-col gap-2 p-2">{m.media.map((x) => <Media key={x.name} root={m.root} dir={m.dir} m={x} />)}</div>}
      {m.errors.length > 0 && (
        <div className="mx-2 mb-2 flex gap-2 rounded-lg bg-error/10 px-2.5 py-1.5 text-[11.5px] text-error">
          <TriangleAlert size={13} className="mt-0.5 shrink-0" />
          <div>{m.errors.map((e) => <div key={e}>No se pudo crear el vídeo de {e}</div>)}</div>
        </div>
      )}
      {m.files.length > 0 && (
        <div className="border-t border-line-soft px-3 py-2">
          <div className="mb-1 text-[11.5px] text-muted">{imported ? "Importado al proyecto:" : "Al importar se añadirá al proyecto:"}</div>
          <ul className="max-h-32 overflow-auto font-mono text-[11.5px] leading-5 text-fg-2">
            {m.files.map((f) => <li key={f} className="flex items-center gap-1.5">{imported && <Check size={11} className="text-success" />}{f}</li>)}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-line-soft px-3 py-2">
        {m.files.length > 0 && (imported
          ? <span className="flex items-center gap-1.5 text-[12px] text-success"><Check size={13} /> Importado</span>
          : <button disabled={busy} onClick={() => void doImport()} className="flex items-center gap-1.5 rounded-md bg-accent px-2.5 py-1 text-[12px] font-medium text-black hover:opacity-90 disabled:opacity-60">
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} Importar al proyecto
            </button>)}
        <button onClick={askChanges} className="flex items-center gap-1.5 rounded-md bg-surface-2 px-2.5 py-1 text-[12px] text-fg-2 hover:text-fg">
          <MessageSquarePlus size={13} /> Pedir cambios
        </button>
        {imported && m.files.length > 0 && <button disabled={busy} onClick={() => void doImport()} className="text-[11.5px] text-muted hover:text-fg">Importar de nuevo</button>}
      </div>
    </div>
  );
}
