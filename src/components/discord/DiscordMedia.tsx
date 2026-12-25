import { useOverlay } from "../../lib/useOverlay";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Copy, ImageIcon, Loader2, Paperclip, X } from "lucide-react";
import { useEffect, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";

import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useDiscord } from "../../features/discord/discord";
import { imageDrag, startDrag } from "../../features/studio/transfers";
import type { DAttachment } from "../../features/discord/discordParse";

const cache = new Map<string, Promise<string>>();
const refreshed = new Set<string>();

/** Attachment as a data URL (fetched by the backend; the CDN host is allowlisted there). */
export function getDataUrl(url: string): Promise<string> {
  let p = cache.get(url);
  if (!p) {
    p = invoke<string>("discord_attachment", { url });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

async function copyImage(a: DAttachment) {
  const blob = await (await fetch(await getDataUrl(a.url))).blob();
  await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
}

function useSrc(a: DAttachment, channelId?: string) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSrc(null);
    setFailed(false);
    if (a.media === "file") return;
    getDataUrl(a.url).then(setSrc, () => {
      // Expired CDN link: reload the channel once to get fresh signed URLs.
      if (channelId && !refreshed.has(a.id)) {
        refreshed.add(a.id);
        void useDiscord.getState().loadMessages(channelId);
      } else setFailed(true);
    });
  }, [a.url, a.id, a.media, channelId]);
  return { src, failed };
}

export async function copyImageWithToast(a: DAttachment) {
  try {
    await copyImage(a);
    toast({ kind: "success", title: "Imagen copiada", detail: "Pégala con ⌘V" });
  } catch (e) {
    toast({ kind: "error", title: "No se pudo copiar la imagen", detail: String(e) });
  }
}

/** Image preview tile: click to open full screen, hover to copy. */
export function Thumb({ a, channelId, onOpen, className }: { a: DAttachment; channelId?: string; onOpen: () => void; className?: string }) {
  const { src, failed } = useSrc(a, channelId);
  return (
    <div className={cn("group relative overflow-hidden rounded-lg bg-surface/50", className)}>
      <button onClick={onOpen} title={`Abrir ${a.filename} · Arrastra a Assets o al agente`}
        {...(src ? imageDrag(src, a.filename) : {})} className="grid aspect-[4/3] w-full place-items-center enabled:cursor-grab active:cursor-grabbing">
        {src ? <img src={src} alt={a.filename} draggable={false} className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" /> : failed ? <span className="flex flex-col items-center gap-1 text-[11px] text-faint"><ImageIcon size={18} />Adjunto caducado</span> : <Loader2 size={16} className="animate-spin text-faint" />}
      </button>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-black/70 to-transparent px-2.5 pb-2 pt-6 opacity-0 transition-opacity group-hover:opacity-100">
        <span className="min-w-0 flex-1 truncate text-[11px] text-white">{a.filename}</span>
        <button onClick={() => void copyImageWithToast(a)} title="Copiar imagen" className="pointer-events-auto grid size-6 place-items-center rounded bg-white/15 text-white hover:bg-white/30">
          <Copy size={12} />
        </button>
      </div>
    </div>
  );
}

function Clip({ a, channelId }: { a: DAttachment; channelId?: string }) {
  const { src, failed } = useSrc(a, channelId);
  const drag = { draggable: true, onDragStart: (e: DragEvent) => startDrag(e, { name: a.filename, size: a.size, image: false, read: () => getDataUrl(a.url) }) };
  return (
    <div {...drag} className="overflow-hidden rounded-lg bg-bg" title={`Arrastra ${a.filename}`}>
      <div className="truncate px-2.5 pt-2 text-[11px] text-fg-2">{a.filename}</div>
      {src ? (
        a.media === "audio" ? <audio controls src={src} className="w-full px-2 pb-2" /> : <video controls playsInline src={src} className="max-h-64 w-full bg-black" />
      ) : failed ? (
        <span className="block px-2.5 py-3 text-[11px] text-faint">Adjunto caducado</span>
      ) : (
        <span className="grid place-items-center py-6"><Loader2 size={16} className="animate-spin text-faint" /></span>
      )}
    </div>
  );
}

export function FileRow({ a }: { a: DAttachment }) {
  return (
    <button draggable onDragStart={(e) => startDrag(e, { name: a.filename, size: a.size, image: false, read: () => getDataUrl(a.url) })} onClick={() => void openUrl(a.url)} title="Abrir en el navegador" className="flex w-full items-center gap-2.5 rounded-lg bg-bg px-3 py-2.5 text-left hover:bg-surface">
      <Paperclip size={14} className="shrink-0 text-muted" />
      <span className="min-w-0 flex-1 truncate text-[13px] text-fg-2">{a.filename}</span>
      <span className="font-mono text-[11px] text-faint">{Math.max(1, Math.round(a.size / 1024))} KB</span>
    </button>
  );
}

/** Full-screen image viewer: ←/→ between images, Esc to close, copy the current one. */
export function Lightbox({ images, index, channelId, onIndex, onClose }: { images: DAttachment[]; index: number | null; channelId?: string; onIndex: (i: number) => void; onClose: () => void }) {
  useOverlay(index !== null);
  const a = index === null ? null : images[index];
  useEffect(() => {
    if (index === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" && index < images.length - 1) onIndex(index + 1);
      else if (e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [index, images.length, onClose, onIndex]);

  return createPortal(
    <AnimatePresence>
      {a && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="fixed inset-0 z-[96] flex flex-col bg-black/92 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          <div className="flex shrink-0 items-center gap-3 px-5 py-3 text-white">
            <span className="min-w-0 flex-1 truncate text-[13px]">{a.filename}</span>
            <span className="font-mono text-[11px] text-white/50">{index! + 1} / {images.length}</span>
            <button onClick={() => void copyImageWithToast(a)} className="flex h-8 items-center gap-1.5 rounded-md bg-white/10 px-3 text-[12px] hover:bg-white/20">
              <Copy size={13} /> Copiar
            </button>
            <button onClick={onClose} title="Cerrar (Esc)" className="grid size-8 place-items-center rounded-md hover:bg-white/10">
              <X size={16} />
            </button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-16 pb-8" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
            <BigImage key={a.id} a={a} channelId={channelId} />
            {index! > 0 && <NavButton side="left" onClick={() => onIndex(index! - 1)} />}
            {index! < images.length - 1 && <NavButton side="right" onClick={() => onIndex(index! + 1)} />}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function BigImage({ a, channelId }: { a: DAttachment; channelId?: string }) {
  const { src } = useSrc(a, channelId);
  return src ? (
    <motion.img initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.18 }} src={src} alt={a.filename} draggable={false} className="max-h-full max-w-full rounded-md object-contain shadow-2xl" />
  ) : (
    <Loader2 size={22} className="animate-spin text-white/60" />
  );
}

const NavButton = ({ side, onClick }: { side: "left" | "right"; onClick: () => void }) => (
  <button onClick={onClick} className={cn("absolute top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20", side === "left" ? "left-4" : "right-4")}>
    {side === "left" ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
  </button>
);

/** Image tiles + fullscreen viewer + file chips for a message's attachments. */
export function DiscordMedia({ attachments, channelId }: { attachments: DAttachment[]; channelId?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const images = attachments.filter((a) => a.media === "image");
  const playable = attachments.filter((a) => a.media === "video" || a.media === "audio");
  const files = attachments.filter((a) => a.media === "file");
  if (!attachments.length) return null;
  return (
    <div className="mt-2 space-y-2">
      {images.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,220px))] gap-2.5">
          {images.map((a, i) => <Thumb key={a.id} a={a} channelId={channelId} onOpen={() => setOpen(i)} />)}
        </div>
      )}
      {playable.map((a) => <Clip key={a.id} a={a} channelId={channelId} />)}
      {files.map((a) => <FileRow key={a.id} a={a} />)}
      <Lightbox images={images} index={open} channelId={channelId} onIndex={setOpen} onClose={() => setOpen(null)} />
    </div>
  );
}
