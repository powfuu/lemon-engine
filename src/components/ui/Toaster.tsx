import { AnimatePresence, motion } from "framer-motion";
import { spring, toast as toastMotion } from "../../lib/motion";
import { X } from "lucide-react";
import { useToasts } from "../../stores/toastStore";
import { cn } from "../../lib/cn";

/** Console-style status glyphs. */
const glyph = { info: "›", success: "✓", error: "✗" };
const tones = { info: "text-fg-2", success: "text-success", error: "text-error" };

export function Toaster() {
  const { toasts, dismiss } = useToasts();
  return (
    <div aria-live="polite" className="pointer-events-none fixed bottom-9 right-4 z-[60] flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-2">
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          return (
            <motion.div
              key={t.id}
              layout
              {...toastMotion}
              transition={spring.smooth /* layout: the stack slides when one leaves */}
              className="pointer-events-auto flex items-start gap-2 rounded-lg bg-surface px-3 py-2.5 shadow-pop"
            >
              <span className={cn("w-3 shrink-0 text-center font-semibold", tones[t.kind])}>{glyph[t.kind]}</span>
              <div
                className={cn("min-w-0 flex-1", t.onClick && "cursor-pointer")}
                onClick={t.onClick ? () => { dismiss(t.id); t.onClick!(); } : undefined}
                role={t.onClick ? "button" : undefined}
              >
                <div className="break-words text-[12.5px] font-medium text-fg">{t.title}</div>
                {t.detail && <div className={cn("mt-0.5 break-words text-[11.5px] text-muted", !t.onClick && "selectable")}>{t.detail}</div>}
              </div>
              <button aria-label="Dismiss" onClick={() => dismiss(t.id)} className="text-faint hover:text-fg">
                <X size={13} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
