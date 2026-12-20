import { GitPullRequest, Loader2 } from "lucide-react";
import { useGit } from "../../features/git/gitStore";
import { SilentError, withAuth } from "../../features/git/withAuth";
import { gitService } from "../../services/git";
import { toast } from "../../stores/toastStore";

export function PullRebaseButton({ path, disabled }: { path: string; disabled: boolean }) {
  const running = useGit((s) => s.rebasing === path);
  const pull = async () => {
    if (useGit.getState().rebasing) return;
    useGit.setState({ rebasing: path });
    try {
      await withAuth(path, () => gitService.pullRebase(path));
      toast({ kind: "success", title: "Pull Fetch Force completado" });
    } catch (e) {
      if (!(e instanceof SilentError)) {
        toast({ kind: "error", title: "Pull Fetch Force interrumpido", detail: String(e) });
      }
    } finally {
      useGit.setState({ rebasing: null });
      void useGit.getState().refresh(path);
    }
  };
  return (
    <button type="button" disabled={disabled || running} onClick={pull}
      title="git pull --rebase --autostash · Reaplica tus commits sobre los cambios remotos y restaura tus cambios locales"
      className="flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs text-fg-2 hover:bg-surface-2 disabled:opacity-50">
      {running ? <Loader2 className="animate-spin" size={13} /> : <GitPullRequest size={13} />}
      Pull Fetch Force
    </button>
  );
}
