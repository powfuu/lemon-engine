import { AttachButton, pasteFiles } from "../ui/AttachButton";
import { prepareUploads, type Upload } from "../../features/studio/attachments";
import { dropZone, local, toAgent, startDrag, type Transfer } from "../../features/studio/transfers";
import { openUrl } from "@tauri-apps/plugin-opener";
import { X, Hash, Loader2, RefreshCw, Send, Copy, Paperclip } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useDiscord } from "../../features/discord/discord";
import type { DMessage } from "../../features/discord/discordParse";
import { toast } from "../../stores/toastStore";
import { timeAgo } from "../../lib/time";
import { mediaKind, mimeFor } from "../../features/studio/media";
import { FullscreenMedia } from "../ui/FullscreenMedia";
import { DiscordMedia, copyImageWithToast, getDataUrl } from "./DiscordMedia";
import { DiscordSetup } from "./DiscordSetup";
import { useStickToBottom } from "../../lib/useStickToBottom";


async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast({ kind: "success", title: "Mensaje copiado" });
  } catch (e) {
    toast({ kind: "error", title: "No se pudo copiar", detail: String(e) });
  }
}

/** First image goes to the clipboard as an image; other files as their links. */
async function copyAttachments(m: DMessage) {
  const img = m.attachments.find((a) => a.isImage);
  if (img) return copyImageWithToast(img);
  await copyText(m.attachments.map((a) => a.url).join("\n"));
}

async function sendToAgent(channel: string, m: DMessage) {
  try {
    await toAgent([{ name: channel, image: false, text: `[Discord #${channel}] `, read: async () => "" },
      ...m.attachments.map((a) => ({ name: a.filename, size: a.size, image: a.isImage, read: () => getDataUrl(a.url) }))]);
  } catch (e) {
    toast({ kind: "error", title: "No se pudo adjuntar", detail: String(e) });
  }
}

export function DiscordView({ channelId, compact = false }: { channelId: string; compact?: boolean }) {
  const { connected, guildId, channels, messages, loading, error, exhausted, loadMessages, loadChannels, poll, botName, botAvatarUrl } = useDiscord();
  const list = messages[channelId] ?? [];
  const [files, setFiles] = useState<Upload[]>([]);
  const [view, setView] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [sending, setSending] = useState(false);
  const attach = async (items: Transfer[]) => {
    if (pending || sending) throw new Error("Espera a que termine la operación en curso");
    setPending(true);
    try {
      const next = await prepareUploads(items, files.length);
      setFiles((prev) => [...prev, ...next]);
    } finally { setPending(false); }
  };
  const history = useRef<HTMLDivElement>(null);
  const onScroll = useStickToBottom(history, `${channelId}:${connected}:${guildId}`);
  const channel = channels.find((c) => c.id === channelId)?.name ?? channelId;

  useEffect(() => {
    if (!connected) return;
    if (!useDiscord.getState().channels.length) void loadChannels();
    void loadMessages(channelId);
    return poll(channelId);
  }, [connected, channelId]);

  // The open channel is read: everything up to its newest message.
  const newest = list.at(-1)?.id;
  useEffect(() => { if (newest) useDiscord.getState().markRead(channelId, newest); }, [channelId, newest]);

  if (!connected || !guildId) return <DiscordSetup />;

  return (
    <div {...dropZone(attach)} className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line-soft px-4">
        <Hash size={14} className="text-muted" />
        <span className="flex-1 truncate text-[13px] font-medium text-fg">{channel}</span>
        <button onClick={() => void loadMessages(channelId)} className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted hover:bg-surface hover:text-fg">
          <RefreshCw size={12} className={loading ? "animate-spin" : ""} /> Actualizar
        </button>
      </div>
      {list.length > 0 && list.every((m) => !m.content && !m.attachments.length && !m.embedsImages.length) && (
        <div className="flex items-center gap-2 border-b border-line-soft bg-warning/10 px-4 py-2 text-[11.5px] text-warning">
          Los mensajes llegan vacíos: activa <b>Message Content Intent</b> en el portal de Discord → tu aplicación → Bot.
          <button onClick={() => void openUrl(`https://discord.com/developers/applications/${useDiscord.getState().botId}/bot`)} className="underline">Abrir</button>
        </div>
      )}
      <div ref={history} onScroll={onScroll} data-resize-hold className={compact ? "min-h-0 flex-1 overflow-y-auto px-3 py-2" : "min-h-0 flex-1 overflow-y-auto px-5 py-3"}>
        {error && <p className="mb-2 rounded-md bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</p>}
        {list.length > 0 && !exhausted[channelId] && (
          <button onClick={() => void loadMessages(channelId, list[0]?.id)} className="mx-auto mb-3 block text-[12px] text-accent hover:underline">Cargar anteriores</button>
        )}
        {list.map((m) => (
          <article key={m.id} className="group relative -mx-2 flex gap-3 rounded-lg px-2 py-2 hover:bg-surface/40">
            {(m.avatarUrl || (m.author === botName && botAvatarUrl)) ? <img src={m.avatarUrl || botAvatarUrl} alt="" className="size-8 shrink-0 rounded-full object-cover" /> : <div className="size-8 shrink-0 rounded-full bg-surface" />}
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="text-[13px] font-medium text-fg">{m.author}</span>
                <span className="text-[11px] text-faint">{timeAgo(m.at)}</span>
              </div>
              {m.content && <p draggable onDragStart={(e) => startDrag(e, {
                text: "[Discord #" + channel + "] " + m.content, name: "mensaje", image: false, read: async () => m.content,
              })} title="Arrastrar al agente" className="select-text whitespace-pre-wrap break-words text-[13.5px] leading-6 text-fg-2">{m.content}</p>}
              <DiscordMedia attachments={m.attachments} channelId={channelId} />
            </div>
            <div className="absolute right-2 top-1 flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
              {m.content && (
                <button onClick={() => void copyText(m.content)} title="Copiar mensaje" aria-label="Copiar mensaje" className="grid h-6 w-6 place-items-center rounded-md bg-surface text-muted hover:text-fg">
                  <Copy size={12} />
                </button>
              )}
              {m.attachments.length > 0 && (
                <button onClick={() => void copyAttachments(m)} title={m.attachments.some((a) => a.isImage) ? "Copiar imagen" : "Copiar enlace del adjunto"} aria-label="Copiar adjunto" className="grid h-6 w-6 place-items-center rounded-md bg-surface text-muted hover:text-fg">
                  <Paperclip size={12} />
                </button>
              )}
              <button onClick={() => void sendToAgent(channel, m)} className="flex h-6 items-center gap-1 rounded-md bg-surface px-2 text-[11px] text-muted hover:text-fg">
                <Send size={11} /> Enviar al agente
              </button>
            </div>
          </article>
        ))}
        {!loading && list.length === 0 && !error && <p className="py-10 text-center text-[12.5px] text-faint">Sin mensajes.</p>}
      </div>
      {pending && <p className="px-3 text-xs text-muted">Preparando adjuntos…</p>}
      {files.length > 0 && <div className="flex shrink-0 gap-2 overflow-x-auto px-3 py-1">
        {files.map((file, i) => {
          const kind = mediaKind(file.name);
          const src = kind === "file" ? "" : `data:${mimeFor(file.name)};base64,${file.base64}`;
          return (
            <div key={i} className="flex shrink-0 items-center gap-2 rounded-md bg-surface px-2 py-1 text-xs">
              {kind === "image" && <button type="button" title="Ver a tamaño completo" onClick={() => setView(i)}><img src={src} alt="" className="h-10 w-10 cursor-zoom-in rounded object-cover" /></button>}
              {kind === "video" && <button type="button" title="Ver a tamaño completo" onClick={() => setView(i)}><video src={src} muted playsInline className="pointer-events-none h-10 w-16 rounded bg-black object-cover" /></button>}
              {kind === "audio" && <button type="button" title="Abrir" onClick={() => setView(i)} className="text-muted">Audio</button>}
              <button disabled={sending} title={"Quitar " + file.name} className="flex items-center gap-1 hover:text-error" onClick={() => setFiles((prev) => prev.filter((_, n) => n !== i))}>
                <span className="max-w-32 truncate">{file.name}</span><X size={12} />
              </button>
            </div>
          );
        })}
        {view !== null && files[view] && mediaKind(files[view].name) !== "file" && (
          <FullscreenMedia src={`data:${mimeFor(files[view].name)};base64,${files[view].base64}`} name={files[view].name} kind={mediaKind(files[view].name) as "image" | "video" | "audio"} onClose={() => setView(null)} />
        )}
      </div>}
      <DiscordComposer addFiles={(files) => attach(files.map(local))} key={channelId} files={files} pending={pending} sending={sending} setSending={setSending} channelId={channelId} channel={channel} onSent={() => {
        setFiles([]);
        requestAnimationFrame(() => history.current?.scrollTo({ top: history.current.scrollHeight }));
      }} />
    </div>
  );
}

function DiscordComposer({ addFiles, channelId, channel, onSent, files, pending, sending, setSending }: { addFiles: (files: File[]) => Promise<void>; files: Upload[]; pending: boolean; sending: boolean; setSending: (value: boolean) => void; channelId: string; channel: string; onSent: () => void }) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = Math.min(112, field.scrollHeight) + "px";
  }, [draft]);
  const inFlight = useRef(false);
  const send = async () => {
    const content = draft.trim();
    if ((!content && !files.length) || pending || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError("");
    try {
      await useDiscord.getState().sendMessage(channelId, content, files);
      setDraft("");
      onSent();
    } catch (e) {
      setError(String(e));
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };
  return (
    <form className="shrink-0 border-t border-line-soft px-3 py-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {error && <p role="alert" className="mb-1 text-[12px] text-error">{error}</p>}
      <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-2 py-1.5 transition-colors focus-within:border-accent/60">
        <AttachButton accept={addFiles} disabled={sending || pending} />
        <textarea onPaste={(e) => pasteFiles(e, addFiles)} ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} rows={1} maxLength={2000}
          readOnly={sending} aria-label={`Mensaje para #${channel}`} placeholder={`Mensaje en #${channel} como bot…`}
          className="min-w-0 flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[13px] leading-5 text-fg outline-none placeholder:text-faint"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }} />
        <button type="submit" disabled={sending || pending || (!draft.trim() && !files.length)} className="inline-flex h-8 min-w-20 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-[12px] font-semibold leading-none text-black transition-colors hover:brightness-105 disabled:bg-surface-2 disabled:text-muted">
          {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={13} />} {sending ? "Enviando…" : "Enviar"}
        </button>
      </div>
    </form>
  );
}
