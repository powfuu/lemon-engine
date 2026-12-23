/**
 * Lemon Studio motion system: one set of curves, springs and presets for the whole app, so every
 * surface moves the same way.
 *
 * Principles:
 * - Things grow from where they come from (a menu from its button, a toast from the bottom).
 * - Entrances use springs (they settle with a little physics); exits are short and quiet, so
 *   closing never makes you wait.
 * - Small distances (4–12 px) and scales (0.94–0.97): motion explains, it never shows off.
 * - Always on: `MotionConfig reducedMotion="never"` (App) ignores the OS "reduce motion" setting.
 */
import type { TargetAndTransition, Transition } from "framer-motion";

export const ease = {
  /** Fast start, long soft landing: entrances and state changes. */
  out: [0.16, 1, 0.3, 1] as [number, number, number, number],
  /** Quiet acceleration: exits. */
  in: [0.55, 0, 0.75, 0.2] as [number, number, number, number],
  inOut: [0.65, 0, 0.35, 1] as [number, number, number, number],
};

export const spring = {
  /** Menus, selects, popovers: quick, no wobble. */
  snappy: { type: "spring", stiffness: 700, damping: 40, mass: 0.6 },
  /** Dialogs, panels, list items: a touch heavier. */
  smooth: { type: "spring", stiffness: 420, damping: 36, mass: 0.8 },
  /** Toasts and confirmations: a small, friendly overshoot. */
  bouncy: { type: "spring", stiffness: 560, damping: 28, mass: 0.7 },
} satisfies Record<string, Transition>;

const exitFast: Transition = { duration: 0.11, ease: ease.in };

interface Preset { initial: TargetAndTransition; animate: TargetAndTransition; exit: TargetAndTransition }

/** Anchored popover (menu, select, context menu). `from`: the side its trigger is on. */
export const popover = (from: "top" | "bottom" = "top"): Preset => {
  const d = from === "top" ? -6 : 6;
  return {
    initial: { opacity: 0, scale: 0.95, y: d },
    animate: { opacity: 1, scale: 1, y: 0, transition: spring.snappy },
    exit: { opacity: 0, scale: 0.97, y: d / 2, transition: exitFast },
  };
};

/** Centered dialog panel (settings, confirmations, command palette). */
export const dialog: Preset = {
  initial: { opacity: 0, scale: 0.95, y: 14 },
  animate: { opacity: 1, scale: 1, y: 0, transition: spring.smooth },
  exit: { opacity: 0, scale: 0.97, y: 8, transition: { duration: 0.14, ease: ease.in } },
};

/** Dimmed backdrop behind a dialog. */
export const backdrop: Preset = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.22, ease: ease.out } },
  exit: { opacity: 0, transition: { duration: 0.16, ease: ease.in } },
};

/** Tooltip: appears just off its element, toward it. */
export const tooltip = (above: boolean): Preset => ({
  initial: { opacity: 0, scale: 0.96, y: above ? 3 : -3 },
  animate: { opacity: 1, scale: 1, y: 0, transition: { duration: 0.16, ease: ease.out } },
  exit: { opacity: 0, transition: { duration: 0.08 } },
});

/** Toast: rises from the bottom with a small bounce, leaves to the side. */
export const toast: Preset = {
  initial: { opacity: 0, y: 28, scale: 0.92 },
  animate: { opacity: 1, y: 0, scale: 1, transition: spring.bouncy },
  exit: { opacity: 0, x: 48, scale: 0.96, transition: { duration: 0.18, ease: ease.in } },
};

/** List item / message entering: rises a little; `i` staggers siblings (capped). */
export const rise = (i = 0): Preset => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { ...spring.smooth, delay: Math.min(i, 8) * 0.03 } },
  exit: { opacity: 0, transition: { duration: 0.1 } },
});

/** Content swapped in place (tabs, settings sections): short crossfade with a hint of travel. */
export const swap: Preset = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.22, ease: ease.out } },
  exit: { opacity: 0, y: -4, transition: { duration: 0.1, ease: ease.in } },
};
