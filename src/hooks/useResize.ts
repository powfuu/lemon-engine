import { useCallback } from "react";

/** Size after a splitter drag. `dir` 1 grows as the pointer moves right/down. */
export function splitSize(start: number, delta: number, dir: 1 | -1, min: number, max: number) {
  return Math.round(Math.min(max, Math.max(min, start + delta * dir)));
}

let shield: HTMLDivElement | undefined;

function cover(cursor: string) {
  if (!shield) {
    shield = document.createElement("div");
    shield.setAttribute("data-resize-shield", "");
    shield.style.cssText = "position:fixed;inset:0;z-index:80;touch-action:none;background:transparent;";
  }
  shield.style.cursor = cursor;
  document.body.append(shield);
}

let dragging = false;

function holdOn() {
  if (dragging) return;
  dragging = true;
  document.documentElement.classList.add("is-resizing");
}

function holdOff() {
  if (!dragging) return;
  dragging = false;
  document.documentElement.classList.remove("is-resizing");
  window.dispatchEvent(new Event("lemon-split-end"));
}

/**
 * Drag a dock splitter. The panel edge tracks the pointer. React and persistence
 * commit once, on release. Observers skip while `html.is-resizing`.
 */
export function useSplit(axis: "x" | "y", size: number, min: number, max: number, dir: 1 | -1, onCommit: (n: number) => void) {
  return useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || dragging) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    try { handle.setPointerCapture(e.pointerId); } catch { /* window listeners still follow the pointer */ }
    const panel = (dir === 1 ? handle.previousElementSibling : handle.nextElementSibling) as HTMLElement | null;
    if (!panel) return;
    const start = axis === "x" ? e.clientX : e.clientY;
    const across = axis === "x";
    let next = size;
    let raf = 0;
    const paint = () => {
      raf = 0;
      panel.style[across ? "width" : "height"] = `${next}px`;
    };
    const move = (ev: PointerEvent) => {
      next = splitSize(size, (across ? ev.clientX : ev.clientY) - start, dir, min, max);
      if (!raf) raf = requestAnimationFrame(paint);
    };
    const up = () => {
      cancelAnimationFrame(raf);
      paint();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", up);
      shield?.remove();
      holdOff();
      if (next !== size) onCommit(next);
    };
    holdOn();
    cover(across ? "col-resize" : "row-resize");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("blur", up);
  }, [axis, size, min, max, dir, onCommit]);
}
