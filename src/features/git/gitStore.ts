import { create } from "zustand";
import { gitMore, gitService, type GitStatus } from "../../services/git";
import { useLibrary } from "../library/libraryStore";
import { isTauri } from "../../lib/platform";

/** path → status (null = not a git repo). Missing key = not checked yet. */
interface GitState {
  rebasing: string | null;
  byPath: Record<string, GitStatus | null>;
  errors: Record<string, string | undefined>;
  refresh: (path: string) => Promise<void>;
}

const inflight = new Set<string>();
const fetching = new Set<string>();
const lastFetch = new Map<string, number>();

export const useGit = create<GitState>()((set) => ({
  rebasing: null,
  byPath: {},
  errors: {},
  async refresh(path) {
    if (!isTauri || inflight.has(path)) return;
    inflight.add(path);
    try {
      const status = await gitService.status(path);
      set((s) => ({ byPath: { ...s.byPath, [path]: status }, errors: { ...s.errors, [path]: undefined } }));
    } catch (error) {
      set((s) => {
        const byPath = { ...s.byPath };
        delete byPath[path];
        return { byPath, errors: { ...s.errors, [path]: String(error) } };
      });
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
  if (fetching.has(path) || Date.now() - (lastFetch.get(path) ?? 0) < 60_000) return;
  fetching.add(path);
  lastFetch.set(path, Date.now());
  void gitMore.checkUpstream(path).then(() => useGit.getState().refresh(path), () => {
    // Offline projects retain their last known upstream state.
  }).finally(() => fetching.delete(path));
}

if (isTauri) {
  window.setInterval(refreshActiveWorkspace, 4000);
  window.addEventListener("focus", refreshActiveWorkspace);
  useLibrary.subscribe((s, prev) => {
    if (s.current !== prev.current) refreshActiveWorkspace();
  });
  queueMicrotask(refreshActiveWorkspace);
}
