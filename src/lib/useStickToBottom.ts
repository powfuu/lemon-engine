import { useEffect, useRef, type RefObject } from "react";

/**
 * Keeps a scroll container pinned to its newest content: it opens at the bottom (also when `key`
 * changes: another chat, session or channel), follows new messages and late-growing content
 * (images and videos loading, markdown), and lets go while the user scrolls up to read.
 * Returns the onScroll handler for the container.
 */
export function useStickToBottom(ref: RefObject<HTMLElement | null>, key: unknown) {
  const stick = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    stick.current = true;
    const pin = () => { if (stick.current) el.scrollTop = el.scrollHeight; };
    pin();
    const raf = requestAnimationFrame(pin);
    const mo = new MutationObserver(pin);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    const ro = new ResizeObserver(pin);
    ro.observe(el);
    // load/loadedmetadata don't bubble: capture them to re-pin when media grows the content.
    el.addEventListener("load", pin, true);
    el.addEventListener("loadedmetadata", pin, true);
    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
      ro.disconnect();
      el.removeEventListener("load", pin, true);
      el.removeEventListener("loadedmetadata", pin, true);
    };
  }, [ref, key]);
  return (e: React.UIEvent<HTMLElement>) => {
    const el = e.currentTarget;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };
}
