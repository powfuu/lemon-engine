import { useOverlay } from "../../lib/useOverlay";
import { AnimatePresence, motion } from "framer-motion";
import { backdrop, dialog } from "../../lib/motion";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";

interface Request {
  title: string;
  label: string;
  value: string;
  placeholder: string;
  okLabel: string;
  resolve: (value: string | null) => void;
}

const useStore = create<{ req: Request | null }>()(() => ({ req: null }));

/** In-app single-line text prompt, styled like ConfirmDialog. Resolves to the trimmed text, or null if cancelled. */
export function promptDialog({ title, label, value = "", placeholder = "", okLabel = "Aceptar" }: { title: string; label: string; value?: string; placeholder?: string; okLabel?: string }) {
  return new Promise<string | null>((resolve) => {
    useStore.getState().req?.resolve(null);
    useStore.setState({ req: { title, label, value, placeholder, okLabel, resolve } });
  });
}

export function PromptDialog() {
  const req = useStore((s) => s.req);
  useOverlay(!!req);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const close = (value: string | null) => {
    req?.resolve(value);
    useStore.setState({ req: null });
  };
  useEffect(() => {
    if (!req) return;
    setText(req.value);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.select(); });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(null); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req]);

  return (
    <AnimatePresence>
      {req && (
        <motion.div className="fixed inset-0 z-[95] grid place-items-center bg-black/50 p-4" {...backdrop} onMouseDown={(e) => e.target === e.currentTarget && close(null)}>
          <motion.div role="dialog" aria-label={req.title} {...dialog} className="w-[420px] max-w-full rounded-xl bg-bg-2 p-5 ring-1 ring-white/[0.04] shadow-[0_24px_64px_-16px_rgba(0,0,0,0.85)]">
            <div className="mb-3 flex items-center gap-2 font-mono text-[13px] text-fg"><span className="text-success">❯</span>{req.title}</div>
            <label className="mb-1.5 block text-[12px] text-muted">{req.label}</label>
            <input
              ref={input}
              value={text}
              placeholder={req.placeholder}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) { e.preventDefault(); close(text.trim()); } }}
              className="w-full rounded-md bg-term px-3 py-2 text-[13px] text-fg outline-none ring-1 ring-line focus:ring-accent"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => close(null)} className="h-8 rounded-md bg-surface-2/60 px-3.5 text-[12.5px] text-muted hover:bg-surface hover:text-fg">Cancelar</button>
              <button disabled={!text.trim()} onClick={() => close(text.trim())} className="h-8 rounded-md bg-fg px-3.5 text-[12.5px] font-medium text-bg hover:bg-fg/85 disabled:opacity-40">{req.okLabel}</button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
