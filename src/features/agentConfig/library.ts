import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "../../stores/persist";
import { mergeLibrary, type Preset } from "./config";

/** Personal rule library: the user's own rule sets, reusable in every project. */
export const useRuleLibrary = create<{
  rules: Preset[];
  save: (p: Preset) => void;
  remove: (id: string) => void;
  merge: (incoming: Preset[]) => void;
}>()(
  persist(
    (set) => ({
      rules: [],
      save: (p) => set((s) => ({ rules: s.rules.some((r) => r.id === p.id) ? s.rules.map((r) => (r.id === p.id ? p : r)) : [...s.rules, p] })),
      remove: (id) => set((s) => ({ rules: s.rules.filter((r) => r.id !== id) })),
      merge: (incoming) => set((s) => ({ rules: mergeLibrary(s.rules, incoming) })),
    }),
    { ...persistOptions, name: "lemon.rules" },
  ),
);
