import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../../lib/platform";

export interface ClaudeModel {
  id: string;
  name: string;
}

/** Claude models the stored Anthropic key can see (newest first); empty without a key. Fetched on demand. */
export const useClaudeModels = create<{ models: ClaudeModel[] | null; busy: boolean; load: () => Promise<void> }>()((set, get) => ({
  models: null,
  busy: false,
  load: async () => {
    if (!isTauri || get().busy) return;
    set({ busy: true });
    try {
      set({ models: await invoke<ClaudeModel[]>("claude_models"), busy: false });
    } catch {
      set({ models: [], busy: false });
    }
  },
}));
