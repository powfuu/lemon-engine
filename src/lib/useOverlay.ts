import { useEffect, type RefObject } from "react";
import { useUi } from "../stores/uiStore";

let seq = 0;

/**
 * While `open`, marks an overlay so the native game (drawn above the web view) can step aside.
 *
 * - No `el`: a blocking overlay (modal, command palette). The game hides whenever it is open.
 * - With `el`: an anchored popover (menu, select). The game hides ONLY while the popover
 *   overlaps the game's rect, so side/toolbar popovers never blank the whole viewport.
 */
export function useOverlay(open: boolean, el?: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    if (!el) {
      useUi.setState((s) => ({ overlays: s.overlays + 1 }));
      return () => { useUi.setState((s) => ({ overlays: Math.max(0, s.overlays - 1) })); };
    }
    const id = ++seq;
    const { setOverlayRect } = useUi.getState();
    const measure = () => {
      const r = el.current?.getBoundingClientRect();
      if (r && r.width > 0) setOverlayRect(id, { x: r.x, y: r.y, w: r.width, h: r.height });
    };
    let raf = requestAnimationFrame(measure);
    const timer = window.setInterval(measure, 200); // follow entrance animation / scroll cheaply
    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(timer);
      setOverlayRect(id, null);
    };
  }, [open, el]);
}

/**
 * A video put in native fullscreen (its own ⛶ button) covers the web view, but the native game
 * window sits above the web view: count native fullscreen as a blocking overlay so the game hides.
 */
export function watchNativeFullscreen() {
  let on = false;
  document.addEventListener("fullscreenchange", () => {
    const now = !!document.fullscreenElement;
    if (now === on) return;
    on = now;
    useUi.setState((s) => ({ overlays: Math.max(0, s.overlays + (now ? 1 : -1)) }));
  });
}
