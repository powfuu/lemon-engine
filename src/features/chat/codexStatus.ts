import { create } from "zustand";
import { codex, type CodexStatus } from "../../services/codex";
import { isTauri } from "../../lib/platform";

/** Cached Codex status (installed, signed in, models) shared by Settings and the chat header. */
export const useCodexStatus = create<{ status: CodexStatus | null; loading: boolean; load: () => Promise<void> }>()((set) => ({
  status: null,
  loading: false,
  load: async () => {
    if (!isTauri) return;
    set({ loading: true });
    try {
      set({ status: await codex.status() });
    } finally {
      set({ loading: false });
    }
  },
}));
