import { create } from "zustand";
import { gitService, type GitStatus } from "../../services/git";
import { useLibrary } from "../library/libraryStore";
import { isTauri } from "../../lib/platform";

/** path → status (null = not a git repo). Missing key = not checked yet. */
interface GitState {
  byPath: Record<string, GitStatus | null>;
  refresh: (path: string) => Promise<void>;
}

const inflight = new Set<string>();

export const useGit = create<GitState>()((set) => ({
  byPath: {},
  async refresh(path) {
    if (!isTauri || inflight.has(path)) return;
    inflight.add(path);
    try {
      const status = await gitService.status(path);
      set((s) => ({ byPath: { ...s.byPath, [path]: status } }));
    } catch {
      set((s) => ({ byPath: { ...s.byPath, [path]: null } }));
    } finally {
      inflight.delete(path);
    }
  },
}));

/** Refreshes the open project. The assistant edits files constantly, so poll. */
function refreshActiveWorkspace() {
  const path = useLibrary.getState().current;
  if (document.hidden || !path) return;
  void useGit.getState().refresh(path);
}

if (isTauri) {
  window.setInterval(refreshActiveWorkspace, 4000);
  window.addEventListener("focus", refreshActiveWorkspace);
  useLibrary.subscribe((s, prev) => {
    if (s.current !== prev.current) refreshActiveWorkspace();
  });
  queueMicrotask(refreshActiveWorkspace);
}
