import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ClaudeLimits } from "./claudeEvents";

/** Last usage windows Claude Code reported (it sends them with every turn). */
export const useClaudeLimits = create<{ limits: ClaudeLimits | null; set: (l: ClaudeLimits) => void }>()(
  persist((set) => ({ limits: null, set: (limits) => set({ limits }) }), { name: "lemon.claudeLimits", partialize: (s) => ({ limits: s.limits }) }),
);
