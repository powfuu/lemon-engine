import { Maximize, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fit, zoomAt, type View } from "../../features/studio/zoom";
import { cn } from "../../lib/cn";

/**
 * Image viewer that always opens fitted to the panel: wheel/pinch zooms toward the cursor,
 * drag pans, double-click toggles fit ↔ 100 %. Pixel art stays sharp when zoomed in.
 */
export function ImageViewer({ src, alt, onSize, onError }: { src: string; alt: string; onSize?: (s: { w: number; h: number }) => void; onError?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 });
  const [fitted, setFitted] = useState(true);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  const boxSize = () => ({ w: box.current?.clientWidth ?? 0, h: box.current?.clientHeight ?? 0 });
  const doFit = useCallback(() => {
    if (!nat) return;
    setView(fit(boxSize(), nat));
    setFitted(true);
  }, [nat]);

  // Fit on load and whenever the panel resizes (while still "fitted").
  useEffect(() => { doFit(); }, [doFit]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onResize = () => { if (!document.documentElement.classList.contains("is-resizing") && fitted) doFit(); };
    const ro = new ResizeObserver(onResize);
    ro.observe(el);
    window.addEventListener("lemon-split-end", onResize);
    return () => { ro.disconnect(); window.removeEventListener("lemon-split-end", onResize); };
  }, [fitted, doFit]);

  // Wheel: zoom toward the cursor (trackpad pinch arrives as ctrl+wheel); passive:false to block page scroll.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const at = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      } else {
        const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025));
        setView((v) => zoomAt(v, factor, at));
      }
      setFitted(false);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const zoomCenter = (factor: number) => {
    const b = boxSize();
    setView((v) => zoomAt(v, factor, { x: b.w / 2, y: b.h / 2 }));
    setFitted(false);
  };
  const actual = () => {
    if (!nat) return;
    const b = boxSize();
    setView({ scale: 1, x: (b.w - nat.w) / 2, y: (b.h - nat.h) / 2 });
    setFitted(false);
  };

  const pct = Math.round(view.scale * 100);
  return (
    <div
      ref={box}
      className={cn("relative h-full w-full select-none overflow-hidden bg-[conic-gradient(var(--color-surface)_25%,var(--color-bg-2)_0_50%,var(--color-surface)_0_75%,var(--color-bg-2)_0)] bg-[length:16px_16px]", drag.current ? "cursor-grabbing" : "cursor-grab")}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }));
        setFitted(false);
      }}
      onPointerUp={() => { drag.current = null; }}
      onDoubleClick={() => (fitted ? actual() : doFit())}
    >
      <img
        src={src}
        alt={alt}
        draggable={false}
        decoding="async"
        onError={onError}
        onLoad={(e) => {
          const s = { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight };
          setNat(s);
          onSize?.(s);
        }}
        style={{ width: nat ? nat.w * view.scale : undefined, height: nat ? nat.h * view.scale : undefined, transform: `translate(${view.x}px, ${view.y}px)`, visibility: nat ? "visible" : "hidden" }}
        className={cn("absolute left-0 top-0 max-w-none origin-top-left", view.scale >= 2 && "[image-rendering:pixelated]")}
      />
      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-xl bg-surface/85 p-1 text-[12px] text-fg-2 shadow-pop backdrop-blur-xl" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <button title="Alejar" onClick={() => zoomCenter(1 / 1.25)} className="grid h-7 w-7 place-items-center rounded-lg hover:bg-surface-2 hover:text-fg"><Minus size={14} /></button>
        <button title="Tamaño real (100 %)" onClick={actual} className="h-7 min-w-14 rounded-lg px-2 font-mono text-[11.5px] hover:bg-surface-2 hover:text-fg">{pct} %</button>
        <button title="Acercar" onClick={() => zoomCenter(1.25)} className="grid h-7 w-7 place-items-center rounded-lg hover:bg-surface-2 hover:text-fg"><Plus size={14} /></button>
        <div className="mx-0.5 h-4 w-px bg-line" />
        <button title="Ajustar a la ventana (doble clic)" onClick={doFit} className={cn("flex h-7 items-center gap-1.5 rounded-lg px-2 hover:bg-surface-2 hover:text-fg", fitted && "text-accent")}><Maximize size={13} /> Ajustar</button>
      </div>
    </div>
  );
}
