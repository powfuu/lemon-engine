import { useOverlay } from "../../lib/useOverlay";
import { X } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";

/** Image, video or audio over the whole window. Esc or the backdrop closes it. */
export function FullscreenMedia({ src, name, kind = "image", onClose }: { src: string; name: string; kind?: "image" | "video" | "audio"; onClose: () => void }) {
  useOverlay(true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[100] flex flex-col bg-black/92" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex items-center gap-3 px-4 py-3 text-white">
        <span className="min-w-0 flex-1 truncate text-[13px]">{name}</span>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="grid size-8 place-items-center rounded-md hover:bg-white/10"><X size={16} /></button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        {kind === "video" ? <video src={src} controls controlsList="nofullscreen" disablePictureInPicture autoPlay loop playsInline className="h-full w-full object-contain" /> : kind === "audio" ? <audio src={src} controls autoPlay className="w-full max-w-md" /> : <img src={src} alt={name} className="h-full w-full object-contain" />}
      </div>
    </div>,
    document.body,
  );
}
