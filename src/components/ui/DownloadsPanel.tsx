import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, ChevronUp, Download as DownloadIcon, X } from "lucide-react";
import { useDownloads, type Download } from "../../features/installer/installer";
import { cn } from "../../lib/cn";

const mb = (n: number) => `${(n / 1048576).toFixed(n > 100 * 1048576 ? 0 : 1)} MB`;
const PHASE = { download: "Descargando", verify: "Verificando", extract: "Instalando", done: "Completado", error: "Error" } as const;

function Row({ d }: { d: Download }) {
  const pct = d.total ? Math.min(100, (d.received / d.total) * 100) : null;
  const busy = d.phase === "download" || d.phase === "verify" || d.phase === "extract";
  return (
    <div className="px-3 py-2.5">
      <div className="flex items-center gap-2 text-[12.5px]">
        <span className="min-w-0 flex-1 truncate text-fg">{d.label}</span>
        {d.phase === "done" ? <Check size={13} className="text-success" /> : <span className={cn("text-[11px]", d.phase === "error" ? "text-error" : "text-muted")}>{PHASE[d.phase]}</span>}
      </div>
      {busy && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-2">
          <div className={cn("h-full rounded-full bg-accent transition-[width]", pct === null && "w-1/3 animate-pulse")} style={pct !== null && d.phase === "download" ? { width: `${pct}%` } : undefined} />
        </div>
      )}
      {d.phase === "download" && <div className="mt-1 text-[11px] text-faint">{mb(d.received)}{d.total ? ` de ${mb(d.total)}` : ""}{pct !== null ? ` · ${pct.toFixed(0)} %` : ""}</div>}
      {d.message && <div className="selectable mt-1 text-[11px] text-error">{d.message}</div>}
    </div>
  );
}

/** Floating download manager (bottom-right), shown while the engine installs what it needs. */
export function DownloadsPanel() {
  const { items, open, installing, setOpen, clearDone } = useDownloads();
  if (!items.length) return null;
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="fixed bottom-9 right-4 z-40 w-80 overflow-hidden rounded-lg bg-bg-2 shadow-pop">
      <header className="flex h-9 items-center gap-2 border-b border-line bg-surface px-3">
        <DownloadIcon size={13} className="text-muted" />
        <span className="flex-1 text-[12px] font-semibold">{installing ? "Instalando componentes" : "Descargas"}</span>
        <button onClick={() => setOpen(!open)} title={open ? "Minimizar" : "Expandir"} className="rounded p-0.5 text-muted hover:text-fg">{open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</button>
        {!installing && <button onClick={clearDone} title="Cerrar" className="rounded p-0.5 text-muted hover:text-fg"><X size={14} /></button>}
      </header>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} className="divide-y divide-line-soft">
            {items.map((d) => <Row key={d.id} d={d} />)}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
