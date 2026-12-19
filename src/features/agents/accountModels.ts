import { create } from "zustand";
import { openai } from "../../services/openai";

/** Model ids of the account, fetched once per session (refresh on demand). */
export const useAccountModels = create<{ ids: string[] | null; error?: string; busy: boolean; load: () => Promise<void> }>()((set) => ({
  ids: null,
  busy: false,
  load: async () => {
    set({ busy: true, error: undefined });
    try {
      set({ ids: await openai.models(), busy: false });
    } catch (e) {
      set({ error: String(e), busy: false });
    }
  },
}));

