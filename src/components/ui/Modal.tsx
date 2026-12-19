import { useOverlay } from "../../lib/useOverlay";
import { motion } from "framer-motion";
import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Centered dialog with a title bar (engine-editor style). Esc or backdrop click closes it. */
export function Modal({ title, onClose, width = 720, children }: { title: string; onClose: () => void; width?: number; children: ReactNode }) {
  useOverlay(true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div
        role="dialog"
        aria-label={title}
        initial={{ opacity: 0, scale: 0.98, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
        style={{ width }}
        className="panel flex max-h-full flex-col shadow-pop"
      >
        <div className="panel-header flex h-11 shrink-0 items-center px-4">
          <div className="text-[13px] font-semibold">{title}</div>
          <div className="flex-1" />
          <button onClick={onClose} title="Cerrar" className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><X size={15} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      </motion.div>
    </div>,
    document.body,
  );
}
