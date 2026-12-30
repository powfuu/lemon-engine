import { Check, Clapperboard, FolderOpen, Loader2, Maximize2, Rocket, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { EVIDENCE_PREFIX, useChats, type ChatMessage } from "../../features/chat/chatStore";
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
      {full && <FullscreenMedia src={url} name={m.name} kind={m.kind === "video" ? "video" : "image"} onClose={() => setFull(false)} />}
      {m.kind === "video"
        ? <video src={url} controls controlsList="nofullscreen" disablePictureInPicture autoPlay loop muted playsInline onDoubleClick={() => setFull(true)} className="max-h-[60vh] w-full bg-black object-contain" />
        : <img src={url} alt={m.name} onClick={() => setFull(true)} className="max-h-[60vh] w-full cursor-zoom-in object-contain" />}
      <figcaption className="flex items-center gap-2 border-t border-line-soft bg-surface px-2.5 py-1 text-[11px] text-muted">
        <span className="min-w-0 flex-1 truncate font-mono">{m.name}</span>
        <span className="text-faint">{sizeLabel(m.bytes)}</span>
        <button onClick={() => setFull(true)} title="Ver a pantalla completa" className="rounded p-0.5 hover:text-fg"><Maximize2 size={12} /></button>
      </figcaption>
    </figure>
  );
}

/** What "Implementar" tells the agent: apply the result for real, so it is ready in the game. */
export function implementPrompt(files: string[]): string {
  return [
    "Implementar: aplica ya en el juego lo que me has enseñado en el resultado, completo y funcionando, sin pedirme confirmación.",
    files.length ? `Ya he importado al proyecto los archivos propuestos: ${files.join(", ")}. Intégralos (escenas, scripts, recursos) donde correspondan.` : "",
    "Comprueba que funciona (pruebas headless y consola sin errores) y que el juego en marcha lo recoge con la recarga en caliente. Al terminar, deja en $LEMON_PREVIEW la evidencia de cómo queda ya implementado (vídeo si hay movimiento, imagen si es estático).",
  ].filter(Boolean).join("\n");
}

/** The agent's result, like Codex: watch what it made, then "Implementar" applies it in the game. */
export function PreviewCard({ m, threadId }: { m: PreviewMsg; threadId: string }) {
  const [busy, setBusy] = useState(false);
  const mark = (p: Partial<PreviewMsg>) =>
    useChats.setState((s) => {
      const t = s.threads[threadId];
      if (!t) return s;
      return { threads: { ...s.threads, [threadId]: { ...t, messages: t.messages.map((x) => (x.id === m.id && x.kind === "preview" ? { ...x, ...p } : x)) } } };
    });
  const implement = async () => {
    setBusy(true);
    try {
      const done = m.files.length ? await previews.import(m.root, m.dir) : [];
      mark({ implemented: true, ...(done.length ? { imported: done } : {}) });
      await useChats.getState().send(threadId, implementPrompt(done), []);
    } catch (e) {
      toast({ kind: "error", title: "No se pudo implementar", detail: String(e) });
    } finally {
      setBusy(false);
    }
  };
  // "Implementar" only for a proposal: files waiting in files/, or a turn that showed the result
  // without touching the project. A turn that already changed the project is applied.
  const turn = useChats((s) => s.threads[threadId]?.turns.find((t) => t.id === m.turnId));
  const ended = !!turn && turn.status !== "running";
  // The automatic "record what you did" turn only films an already applied change.
  const evidence = useChats((s) => !!turn && !!s.threads[threadId]?.messages.some((x) => x.kind === "user" && x.at === turn.startedAt && x.text.startsWith(EVIDENCE_PREFIX)));
  const applied = ended && ((turn.files ?? 0) > 0 || evidence) && m.files.length === 0;
  const proposal = m.files.length > 0 || (ended && (turn.files ?? 0) === 0 && !evidence);
  const done = m.implemented || !!m.imported;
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
          <div className="mb-1 text-[11.5px] text-muted">{m.imported ? "Añadido al proyecto:" : "Al implementar se añadirá al proyecto:"}</div>
          <ul className="max-h-32 overflow-auto font-mono text-[11.5px] leading-5 text-fg-2">
            {m.files.map((f) => <li key={f} className="flex items-center gap-1.5">{m.imported && <Check size={11} className="text-success" />}{f}</li>)}
          </ul>
        </div>
      )}
      {(done || applied || proposal) && <div className="flex items-center gap-2 border-t border-line-soft px-3 py-2">
        {applied && !done
          ? <span className="flex items-center gap-1.5 text-[12px] text-success"><Check size={13} /> Ya aplicado en el proyecto</span>
          : done
          ? <span className="flex items-center gap-1.5 text-[12px] text-success"><Check size={13} /> Implementado</span>
          : <button disabled={busy} onClick={() => void implement()} title="Aplica el cambio en el juego" className="flex items-center gap-1.5 rounded-md bg-accent px-3 py-1 text-[12px] font-semibold text-black hover:opacity-90 disabled:opacity-60">
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Rocket size={13} />} Implementar
            </button>}
      </div>}
    </div>
  );
}
