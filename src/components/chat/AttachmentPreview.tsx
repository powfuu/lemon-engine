import { Paperclip } from "lucide-react";
import { useEffect, useState } from "react";
import { assetUrl } from "../../features/studio/assets";
import { mimeFor, parseMediaUrl, type MediaKind } from "../../features/studio/media";
import { imageDrag } from "../../features/studio/transfers";
import { fs } from "../../services/workspace";
import { cn } from "../../lib/cn";
import { FullscreenMedia } from "../ui/FullscreenMedia";

/** Image, video, audio or file chip for a chat attachment. `media:` urls point at a project file. */
export function AttachmentPreview({ src, root, className }: { src: string; root: string; className?: string }) {
  const parsed = parseMediaUrl(src);
  const [url, setUrl] = useState(parsed ? "" : src);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const item = parseMediaUrl(src);
    if (!item) { setUrl(src); return; }
    if (!root) return;
    let live = true;
    void (async () => {
      const served = await assetUrl(root, item.path).catch(() => "");
      const next = served || `data:${mimeFor(item.path)};base64,${await fs.readBase64({ game: root, studio: null }, item.path)}`;
      if (live) setUrl(next);
    })().catch(() => undefined);
    return () => { live = false; };
  }, [src, root]);
  const kind: MediaKind = parsed?.kind ?? (src.startsWith("data:video") ? "video" : src.startsWith("data:audio") ? "audio" : "image");
  const zoom = () => { if (url && kind !== "file") setOpen(true); };
  const frame = open && url && kind !== "file" ? <FullscreenMedia src={url} name={parsed?.path.split("/").pop() ?? "Adjunto"} kind={kind} onClose={() => setOpen(false)} /> : null;
  if (!parsed) return <>{frame}<img {...imageDrag(src)} src={src} alt="" onClick={zoom} className={cn("cursor-zoom-in", className)} /></>;
  const name = parsed.path.split("/").pop() ?? parsed.path;
  if (parsed.kind === "image") return <>{frame}{url ? <img src={url} alt={name} onClick={zoom} className={cn("max-h-40 max-w-full cursor-zoom-in rounded-md object-cover", className)} /> : <span className={cn("inline-block h-14 w-14 rounded-md bg-surface-2", className)} />}</>;
  if (parsed.kind === "video") return <>{frame}<video src={url} controls playsInline title={name} onDoubleClick={zoom} className={cn("max-h-40 max-w-full cursor-zoom-in rounded-md bg-black", className)} /></>;
  if (parsed.kind === "audio") return <>{frame}<audio src={url} controls title={name} onDoubleClick={zoom} className={cn("h-8 w-52", className)} /></>;
  return (
    <span title={parsed.path} className={cn("flex h-14 max-w-44 items-center gap-1.5 rounded-md bg-surface-2 px-2 text-[11px] text-fg-2", className)}>
      <Paperclip size={12} className="shrink-0 text-muted" />
      <span className="truncate">{name}</span>
    </span>
  );
}
