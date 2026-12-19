import { create } from "zustand";
import { confirmDialog } from "../../components/ui/ConfirmDialog";

export type GitTab = "changes" | "history" | "branches" | "stash" | "pull requests";

/** Which tab each repo's Git view shows, so alerts can send you to the right place. */
export const useGitTabs = create<{ byPath: Record<string, GitTab>; set: (path: string, tab: GitTab) => void }>()((set) => ({
  byPath: {},
  set: (path, tab) => set((s) => ({ byPath: { ...s.byPath, [path]: tab } })),
}));

export const isConflictError = (e: unknown) => /conflict|unmerged files|not possible because you have unmerged/i.test(String(e));

/** A git action hit merge conflicts: say so plainly and offer to go resolve them. */
export async function conflictAlert(repo: string, what: string) {
  const go = await confirmDialog({
    title: "Conflictos de merge",
    message: `${what}\n\nAlgunos archivos cambiaron en ambas ramas. Resuélvelos (cada archivo muestra sus conflictos), márcalos como resueltos y termina el merge, o abórtalo para volver atrás.`,
    okLabel: "Resolver conflictos",
    danger: true,
  });
  if (go) useGitTabs.getState().set(repo, "changes");
}
