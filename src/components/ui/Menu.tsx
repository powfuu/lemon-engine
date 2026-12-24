import { AnimatePresence, motion } from "framer-motion";
import { popover as popoverMotion } from "../../lib/motion";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { useOverlay } from "../../lib/useOverlay";
import { cn } from "../../lib/cn";

export interface MenuItem { icon?: ReactNode; label: string; hint?: string; onSelect: () => void; danger?: boolean; active?: boolean; disabled?: boolean }

/** Small anchored menu (portal, closes on outside click / Esc). */
export function Menu({ trigger, items, label }: { trigger: ReactNode; items: MenuItem[]; label: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  useOverlay(open, popover);
  useEffect(() => {
    if (!open) return;
    const r = btn.current!.getBoundingClientRect();
    setPos({ top: r.bottom + 6, right: window.innerWidth - r.right });
    const close = (e: Event) => { if (!(e.target as HTMLElement).closest?.("[data-menu]")) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); } };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <>
      <button ref={btn} type="button" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} data-menu className={cn("grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-fg", open && "bg-surface-2 text-fg")}>
        {trigger}
      </button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={popover}
              role="menu"
              data-menu
              {...popoverMotion("top")}
              style={{ top: pos.top, right: pos.right }}
              className="fixed z-[90] min-w-56 origin-top-right rounded-xl bg-surface/90 p-1 shadow-pop backdrop-blur-xl"
            >
              {items.map((it) => (
                <button key={it.label} role="menuitem" disabled={it.disabled} onClick={() => { setOpen(false); it.onSelect(); }} className={cn("flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[12.5px]", it.disabled ? "cursor-default opacity-40" : "hover:bg-fg/[0.07]", it.danger ? "text-error" : it.active ? "text-fg" : "text-fg-2 hover:text-fg")}>
                  <span className={cn(it.active ? "text-accent" : "text-muted")}>{it.icon}</span>
                  <span className="flex-1">{it.label}</span>
                  {it.active && <Check size={13} className="text-accent" />}
                  {it.hint && <kbd className="font-mono text-[10.5px] text-faint">{it.hint}</kbd>}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
