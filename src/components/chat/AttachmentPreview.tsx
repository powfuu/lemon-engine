import { Paperclip } from "lucide-react";
import { useEffect, useState } from "react";
import { assetUrl } from "../../features/studio/assets";
import { mimeFor, parseMediaUrl } from "../../features/studio/media";
import { imageDrag } from "../../features/studio/transfers";
import { fs } from "../../services/workspace";
import { cn } from "../../lib/cn";

/** Image, video, audio or file chip for a chat attachment. `media:` urls point at a project file. */
export function AttachmentPreview({ src, root, className }: { src: string; root: string; className?: string }) {
  const parsed = parseMediaUrl(src);
  const [url, setUrl] = useState(parsed ? "" : src);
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
  if (!parsed) return <img {...imageDrag(src)} src={src} alt="" className={className} />;
  const name = parsed.path.split("/").pop() ?? parsed.path;
  if (parsed.kind === "image") return url ? <img src={url} alt={name} className={cn("max-h-40 max-w-full rounded-md object-cover", className)} /> : <span className={cn("inline-block h-14 w-14 rounded-md bg-surface-2", className)} />;
  if (parsed.kind === "video") return <video src={url} controls playsInline title={name} className={cn("max-h-40 max-w-full rounded-md bg-black", className)} />;
  if (parsed.kind === "audio") return <audio src={url} controls title={name} className={cn("h-8 w-52", className)} />;
  return (
    <span title={parsed.path} className={cn("flex h-14 max-w-44 items-center gap-1.5 rounded-md bg-surface-2 px-2 text-[11px] text-fg-2", className)}>
      <Paperclip size={12} className="shrink-0 text-muted" />
      <span className="truncate">{name}</span>
    </span>
  );
}
