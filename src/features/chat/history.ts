export interface HistoryState { index: number; draft: string; text?: string }

/**
 * Terminal-style history over `past` (oldest → newest). index -1 = the draft being typed, which is
 * kept aside when moving into history and given back when coming out. `text` = what to show (undefined = no change).
 */
export function historyStep(past: string[], s: { index: number; draft: string }, dir: "up" | "down", current: string): HistoryState {
  if (!past.length) return { index: s.index, draft: s.draft };
  if (dir === "up") {
    const index = s.index === -1 ? past.length - 1 : Math.max(0, s.index - 1);
    return { index, draft: s.index === -1 ? current : s.draft, text: past[index] };
  }
  if (s.index === -1) return { index: -1, draft: s.draft };
  if (s.index >= past.length - 1) return { index: -1, draft: s.draft, text: s.draft };
  return { index: s.index + 1, draft: s.draft, text: past[s.index + 1] };
}
