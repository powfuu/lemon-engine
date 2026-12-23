import { AnimatePresence, motion } from "framer-motion";
import type { ReactNode } from "react";
import { ease, spring } from "../../lib/motion";

/** Shows/hides content by animating its height (and a soft fade), instead of popping in and out. */
export function Collapse({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="collapse"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1, transition: { height: spring.smooth, opacity: { duration: 0.2, delay: 0.04, ease: ease.out } } }}
          exit={{ height: 0, opacity: 0, transition: { height: { duration: 0.18, ease: ease.inOut }, opacity: { duration: 0.08 } } }}
          style={{ overflow: "hidden" }}
          className={className}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
