import { useEffect } from "react";
import { useUi } from "../stores/uiStore";

/** While `open`, counts as an overlay so the native game window/layer steps aside (it is drawn above the page). */
export function useOverlay(open: boolean) {
  useEffect(() => {
    if (!open) return;
    useUi.setState((s) => ({ overlays: s.overlays + 1 }));
    return () => { useUi.setState((s) => ({ overlays: Math.max(0, s.overlays - 1) })); };
  }, [open]);
}
