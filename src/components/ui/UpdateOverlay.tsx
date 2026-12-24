import { AnimatePresence, motion } from "framer-motion";
import { LogoMark } from "./Logo";
import { useAppUpdate } from "../../services/updater";

/** Full-screen "updating…" state so the restart never feels like an abrupt crash. */
export function UpdateOverlay() {
  const installing = useAppUpdate((s) => s.installing);
  const latest = useAppUpdate((s) => s.latest);
  return (
    <AnimatePresence>
      {installing && (
        <motion.div
          key="update-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          className="fixed inset-0 z-[200] flex flex-col items-center justify-center gap-7"
          style={{ background: "radial-gradient(62% 50% at 50% 40%, color-mix(in srgb, var(--color-accent) 14%, transparent), transparent 70%), var(--color-bg)" }}
        >
          <motion.div animate={{ scale: [1, 1.06, 1] }} transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}>
            <LogoMark size={84} />
          </motion.div>
          <div className="text-center">
            <div className="text-[15.5px] font-semibold tracking-tight text-fg">Actualizando Lemon Studio{latest ? ` a ${latest}` : ""}</div>
            <div className="mt-1.5 text-[12.5px] text-muted">Descargando e instalando… La app se reiniciará sola en unos segundos.</div>
          </div>
          <div className="relative h-[3px] w-44 overflow-hidden rounded-full bg-white/10">
            <motion.span
              className="absolute inset-y-0 w-2/5 rounded-full"
              style={{ background: "linear-gradient(90deg, transparent, var(--color-accent), transparent)" }}
              animate={{ x: ["-130%", "320%"] }}
              transition={{ duration: 1.15, repeat: Infinity, ease: "easeInOut" }}
            />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
