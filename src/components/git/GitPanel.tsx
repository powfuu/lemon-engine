import { spring } from "../../lib/motion";
import { PullRebaseButton } from "./PullRebaseButton";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, ArrowUp, Check, Copy, FileCode2, GitBranch, GitCommitHorizontal, Loader2, Minus, Plus, RefreshCw, Undo2 } from "lucide-react";
import { ContextMenu } from "../ui/ContextMenu";
import { confirmDialog } from "../ui/ConfirmDialog";
import { openFile } from "../../lib/openFile";
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { gitMore, gitService, type Commit, type FileChange } from "../../services/git";
import { useGit } from "../../features/git/gitStore";
import { toast } from "../../stores/toastStore";
import { hasMod, modKey } from "../../lib/platform";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/cn";
import { IconButton } from "../ui/IconButton";
import { Kbd } from "../ui/Kbd";
import { DiffView } from "./DiffView";
import { BranchMenu } from "./BranchMenu";
import { EmptyLine } from "../ui/primitives";
import { HistoryView } from "./HistoryView";
import { BranchesView } from "./BranchesView";
import { StashView } from "./StashView";
import { RefChips } from "./ui";
import { SilentError, withAuth } from "../../features/git/withAuth";
import { conflictAlert, isConflictError, useGitTabs, type GitTab } from "../../features/git/conflicts";
import { MergeBanner } from "./MergeBanner";

const TABS = ["changes", "history", "branches", "stash"] as const;

type Selected = { path: string; staged: boolean; untracked: boolean };

const letter = (f: FileChange, staged: boolean) => (f.untracked ? "U" : f.conflicted ? "!" : staged ? f.index : f.worktree);
const tone: Record<string, string> = { M: "text-warning", A: "text-success", U: "text-success", D: "text-error", R: "text-fg-2", C: "text-fg-2", "!": "text-error" };

/** Git for one project: branch, staged/unstaged changes with diffs, commit, push/pull, history. */
/** `full`: fills its container (Git tab) instead of the compact panel height. */
export function GitPanel({ path, full = false }: { path: string; full?: boolean }) {
  const rebasing = useGit((s) => s.rebasing === path);
  const status = useGit((g) => g.byPath[path]);
  const error = useGit((g) => g.errors[path]);
  const refresh = useGit((g) => g.refresh);
  const [selected, setSelected] = useState<Selected | null>(null);
  // Multi-selection for stage / discard: keys are "<staged>:<path>". Anchor for shift-click ranges.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<null | "commit" | "push" | "pull">(null);
  const [log, setLog] = useState<Commit[]>([]);
  const tab = useGitTabs((t) => t.byPath[path] ?? "changes");
  const setTab = (t: GitTab) => useGitTabs.getState().set(path, t);
  // Opening Changes puts the cursor in the commit message.
  const messageBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (tab === "changes") messageBox.current?.focus({ preventScroll: true });
  }, [tab, path]);
  const [openCommit, setOpenCommit] = useState<string | null>(null);
  const push = async () => {
    if (!status || busy) return;
    const n = status.ahead;
    const last = status.lastCommit;
    await act(
      "push",
      () => gitService.push(path),
      !status.upstream ? `Published ${status.branch} to origin` : n > 0 ? `Pushed ${n} commit${n === 1 ? "" : "s"} to ${status.upstream}` : `${status.branch} is already up to date`,
      last ? `latest: ${last.short} ${last.subject}` : undefined,
    );
  };
  const showCommit = (hash: string | null) => {
    setOpenCommit(hash);
    setTab("history");
  };

  // The refresh icon must actually talk to the remote: fetch first so `behind` reflects new
  // upstream commits now (a local-only refresh never discovers them), then re-read the status.
  const [fetchingManual, setFetchingManual] = useState(false);
  const fetchAndRefresh = async () => {
    if (fetchingManual) return;
    setFetchingManual(true);
    try {
      await gitMore.fetch(path);
      await refresh(path);
      await refresh(path); // waits for any poll that was already reading the old status
      const st = useGit.getState().byPath[path];
      const behind = st?.behind ?? 0;
      toast({ kind: "success", title: behind > 0 ? `${behind} ${behind === 1 ? "commit nuevo" : "commits nuevos"} en el remoto` : "Al día con el remoto" });
    } catch (e) {
      toast({ kind: "error", title: "No se pudo contactar con el remoto", detail: String(e) });
      void refresh(path);
    } finally {
      setFetchingManual(false);
    }
  };

  useEffect(() => {
    void refresh(path);
  }, [path, refresh]);
  const head = status?.lastCommit?.hash;
  useEffect(() => {
    if (status) void gitService.log(path, 8).then(setLog).catch(() => setLog([]));
  }, [path, head, status]);

  // Keep the open diff in sync with the working tree.
  const fingerprint = status?.files.map((f) => f.path + f.index + f.worktree).join("|");
  useEffect(() => {
    if (!selected) return setDiff(null);
    void gitService.diff(path, selected.path, selected.staged, selected.untracked).then(setDiff).catch((e) => setDiff(String(e)));
  }, [path, selected, fingerprint]);

  const { conflicts, staged, changes } = useMemo(() => {
    const files = status?.files ?? [];
    return {
      conflicts: files.filter((f) => f.conflicted),
      staged: files.filter((f) => f.staged && !f.conflicted),
      changes: files.filter((f) => (f.unstaged || f.untracked) && !f.conflicted),
    };
  }, [status]);
  // During a merge the commit finishes it: prefill git's merge message.
  const [mergeMsg, setMergeMsg] = useState<string | null>(null);
  useEffect(() => {
    void invoke<{ message: string } | null>("git_merge_state", { repo: path }).then((m) => setMergeMsg(m?.message ?? null)).catch(() => setMergeMsg(null));
  }, [path, fingerprint]);
  useEffect(() => {
    if (mergeMsg) setMessage((m) => m || mergeMsg);
  }, [mergeMsg]);

  if (error) return (
    <div className="space-y-2 break-words p-4 text-xs text-fg-2">
      <p>No se pudo consultar Git en {path}</p>
      <pre className="whitespace-pre-wrap text-error">{error}</pre>
      <button className="underline" onClick={() => void refresh(path)}>Reintentar</button>
    </div>
  );
  if (status === undefined) return <EmptyLine icon={GitBranch}>Leyendo repositorio…</EmptyLine>;
  if (status === null) return <EmptyLine icon={GitBranch}>No es un repositorio git.</EmptyLine>;

  const act = async (label: typeof busy, fn: () => Promise<unknown>, ok?: string, detail?: string) => {
    setBusy(label);
    try {
      await withAuth(path, fn);
      if (ok) toast({ kind: "success", title: ok, detail });
    } catch (e) {
      if (isConflictError(e)) void conflictAlert(path, `git ${label} stopped on conflicts.`);
      else if (!(e instanceof SilentError)) toast({ kind: "error", title: `Falló git ${label}`, detail: String(e) });
    } finally {
      setBusy(null);
      void refresh(path);
    }
  };
  const run = (fn: () => Promise<unknown>) => fn().catch((e) => toast({ kind: "error", title: "Falló git", detail: String(e) })).finally(() => refresh(path));

  const commit = () => {
    const msg = message.trim();
    if (!msg) return;
    void act("commit", async () => {
      if (staged.length === 0) await gitService.stage(path, changes.map((f) => f.path));
      await gitService.commit(path, msg);
      setMessage("");
      setSelected(null);
    }, "Committed");
  };

  const keyOf = (f: FileChange, isStaged: boolean) => `${isStaged}:${f.path}`;

  /** Discard local changes to these files, after confirming (it can't be undone). */
  const discard = async (files: FileChange[], isStaged: boolean) => {
    if (!files.length) return;
    const what = files.length === 1 ? files[0]!.path : `${files.length} files`;
    const ok = await confirmDialog({
      title: "Descartar cambios",
      message: `¿Descartar todos los cambios de ${what}? No se puede deshacer.` + (files.some((f) => f.untracked) ? "\nLos archivos nuevos (sin seguimiento) se eliminarán." : ""),
      okLabel: "Descartar",
    });
    if (!ok) return;
    const newInIndex = (f: FileChange) => isStaged && f.index === "A";
    await run(() =>
      gitService.discard(
        path,
        files.filter((f) => !f.untracked && !newInIndex(f)).map((f) => f.path),
        files.filter(newInIndex).map((f) => f.path),
        files.filter((f) => f.untracked).map((f) => f.path),
      ),
    );
    setPicked(new Set());
    setSelected(null);
  };

  const section = (title: string, files: FileChange[], isStaged: boolean) => {
    if (!files.length) return false;
    const toggleStage = (list: FileChange[]) => void run(() => (isStaged ? gitService.unstage : gitService.stage)(path, list.map((f) => f.path)));
    const pickedHere = files.filter((f) => picked.has(keyOf(f, isStaged)));
    const click = (e: React.MouseEvent, f: FileChange, i: number) => {
      const k = keyOf(f, isStaged);
      if (e.shiftKey && anchor.current) {
        const from = files.findIndex((x) => keyOf(x, isStaged) === anchor.current);
        if (from >= 0) {
          const [a, b] = from < i ? [from, i] : [i, from];
          setPicked(new Set(files.slice(a, b + 1).map((x) => keyOf(x, isStaged))));
          return;
        }
      }
      if (e.metaKey || e.ctrlKey) {
        setPicked((p) => {
          const n = new Set(p);
          if (n.has(k)) n.delete(k);
          else n.add(k);
          return n;
        });
      } else {
        setPicked(new Set([k]));
        setSelected({ path: f.path, staged: isStaged, untracked: f.untracked });
      }
      anchor.current = k;
    };
    return (
      <div>
        <div className="group flex h-7 items-center gap-2 px-3 term-heading">
          {title} <span className="font-mono normal-case tracking-normal">{files.length}</span>
          {pickedHere.length > 1 && <span className="rounded-sm bg-fg px-1.5 font-mono text-[10px] normal-case tracking-normal text-bg">{pickedHere.length} selected</span>}
          <span className="ml-auto flex items-center gap-1 normal-case tracking-normal opacity-0 transition-opacity group-hover:opacity-100">
            {title !== "Conflicts" && (
              <button onClick={() => void discard(files, isStaged)} title={`Descartar todos los cambios en ${title.toLowerCase()}`} className="flex h-5 items-center gap-1 rounded px-1.5 font-mono text-[10.5px] text-muted hover:bg-error/10 hover:text-error">
                <Undo2 size={11} /> discard all
              </button>
            )}
            <IconButton icon={isStaged ? Minus : Plus} size="sm" label={isStaged ? "Unstage all" : "Stage all"} onClick={() => toggleStage(files)} />
          </span>
        </div>
        {files.map((f, i) => {
          const l = letter(f, isStaged);
          const k = keyOf(f, isStaged);
          const sel = picked.has(k) || (selected?.path === f.path && selected.staged === isStaged);
          const name = f.path.split("/").pop();
          const dir = f.path.slice(0, f.path.length - (name?.length ?? 0));
          // Acting on a picked row acts on the whole selection; otherwise just on this file.
          const targets = () => (picked.has(k) && pickedHere.length > 1 ? pickedHere : [f]);
          const n = picked.has(k) && pickedHere.length > 1 ? ` ${pickedHere.length} files` : "";
          return (
            <ContextMenu
              key={k}
              items={[
                { label: `${isStaged ? "Quitar del stage" : "Añadir al stage"}${n}`, icon: isStaged ? Minus : Plus, onSelect: () => toggleStage(targets()) },
                ...(!f.conflicted ? [{ label: `Descartar cambios${n}…`, icon: Undo2, danger: true, onSelect: () => void discard(targets(), isStaged) }] : []),
                { label: "Abrir archivo", icon: FileCode2, onSelect: () => void openFile(path, f.path) },
                { label: "Copiar ruta", icon: Copy, onSelect: () => void navigator.clipboard.writeText(f.path) },
              ]}
            >
            <div
              onClick={(e) => click(e, f, i)}
              onContextMenu={() => !picked.has(k) && setPicked(new Set([k]))}
              className={cn("group flex h-7 cursor-default select-none items-center gap-2 px-3 text-[12px]", f.conflicted ? (sel ? "bg-error/20 text-fg" : "bg-error/[0.07] text-fg hover:bg-error/15") : sel ? "bg-surface-2 text-fg" : "text-fg-2 hover:bg-surface/60")}
            >
              <span className={cn("w-3 text-center font-mono text-[11px] font-semibold", tone[l] ?? "text-muted")}>{l}</span>
              <span className="truncate">{name}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-faint">{dir}</span>
              <span className="flex opacity-0 group-hover:opacity-100">
                {!f.conflicted && <IconButton icon={Undo2} size="sm" label="Descartar cambios" onClick={() => void discard([f], isStaged)} />}
                <IconButton icon={FileCode2} size="sm" label="Abrir archivo" onClick={() => void openFile(path, f.path)} />
                <IconButton icon={isStaged ? Minus : Plus} size="sm" label={isStaged ? "Quitar del stage" : "Añadir al stage"} onClick={() => toggleStage([f])} />
              </span>
            </div>
            </ContextMenu>
          );
        })}
      </div>
    );
  };

  return (
    <div className={cn("flex flex-col", full && "h-full min-h-[310px]")}>
      {/* Branch bar */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2 border-b border-line-soft px-3 py-2">
        {/* Branch info takes the row; when the pane is narrow the actions wrap below instead of squeezing it. */}
        <div className="flex min-w-[12rem] flex-1 items-center gap-2">
        <BranchMenu repo={path} current={status.branch} />
        {status.upstream && status.upstream !== `origin/${status.branch}` && (
          <span className="min-w-0 shrink truncate whitespace-nowrap font-mono text-[11px] text-faint" title={status.upstream}>→ {status.upstream}</span>
        )}
        {status.upstream && status.upstream === `origin/${status.branch}` && (
          <span className="shrink-0 font-mono text-[11px] text-faint" title={status.upstream}>→ origin</span>
        )}
        {status.ahead > 0 && <span className="flex shrink-0 items-center gap-0.5 font-mono text-[11px] text-fg-2"><ArrowUp size={11} />{status.ahead}</span>}
        {status.behind > 0 && <span className="flex shrink-0 items-center gap-0.5 font-mono text-[11px] text-warning"><ArrowDown size={11} />{status.behind}</span>}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
        <button
          disabled={!!busy || rebasing}
          title={status.behind > 0 ? `Traer ${status.behind} ${status.behind === 1 ? "commit" : "commits"} de ${status.upstream ?? "origin"}` : "Traer los cambios del remoto"}
          onClick={() => {
            const n = status.behind;
            void act(
              "pull",
              () => gitService.pull(path),
              n > 0 ? `Pull: ${n} ${n === 1 ? "commit" : "commits"} en ${status.branch}` : `Pull: ${status.branch} está al día`,
              status.upstream ?? "origin",
            );
          }}
          className={cn(
            "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] disabled:opacity-50",
            status.behind > 0 ? "bg-fg text-bg hover:bg-fg/85" : "text-fg-2 hover:bg-surface",
          )}
        >
          {busy === "pull" ? <Loader2 size={12} className="animate-spin" /> : <ArrowDown size={12} />} Pull
          {status.behind > 0 && <span className="font-mono text-[10.5px] opacity-70">{status.behind}</span>}
        </button>
        <PullRebaseButton path={path} disabled={!!busy} />
        <button
          disabled={!!busy || rebasing}
          title={!status.upstream ? `Publish ${status.branch} to origin` : status.ahead > 0 ? `${status.ahead} commit${status.ahead === 1 ? "" : "s"} to push to ${status.upstream}` : "Nothing to push"}
          onClick={() => void push()}
          className={cn(
            "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] disabled:opacity-50",
            status.ahead > 0 || !status.upstream ? "bg-fg text-bg hover:bg-fg/85" : "text-fg-2 hover:bg-surface",
          )}
        >
          {busy === "push" ? <Loader2 size={12} className="animate-spin" /> : <ArrowUp size={12} />} Push
          {status.ahead > 0 && <span className="font-mono text-[10.5px] opacity-70">{status.ahead}</span>}
        </button>
        <IconButton icon={RefreshCw} size="sm" label="Buscar cambios del remoto" spinning={fetchingManual} onClick={() => void fetchAndRefresh()} />
        </div>
      </div>

      <MergeBanner repo={path} />
      {full && (
        <div role="tablist" className="flex shrink-0 items-stretch gap-1 border-b border-line-soft px-3">
          {TABS.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn("relative h-9 px-3 text-[12px] font-medium transition-colors", tab === t ? "text-fg" : "text-muted hover:text-fg-2")}
            >
              {{ changes: "Cambios", history: "Historial", branches: "Ramas", stash: "Stash" }[t]}
              {t === "changes" && status.files.some((f) => f.conflicted) ? (
                <span className="ml-1.5 rounded-sm bg-error px-1 text-[10px] font-semibold text-white">{status.files.filter((f) => f.conflicted).length} conflicts</span>
              ) : (
                t === "changes" && status.files.length > 0 && <span className="ml-1.5 text-faint">{status.files.length}</span>
              )}
              {tab === t && <motion.span layoutId={`git-tab-${path}`} className="absolute inset-x-1 bottom-0 h-[2px] rounded-full bg-accent" transition={spring.snappy} />}
            </button>
          ))}
        </div>
      )}
      {full && tab === "history" && <div className="min-h-0 flex-1"><HistoryView key={openCommit ?? "none"} repo={path} initial={openCommit} /></div>}
      {full && tab === "branches" && <div className="min-h-0 flex-1"><BranchesView repo={path} /></div>}
      {full && tab === "stash" && <div className="min-h-0 flex-1"><StashView repo={path} /></div>}
      {(!full || tab === "changes") && (<>
      <div className={cn("grid grid-cols-[clamp(265px,32%,380px)_minmax(0,1fr)] @max-2xl:grid-cols-1", full ? "min-h-0 flex-1 grid-rows-[minmax(0,1fr)] @max-2xl:grid-rows-[minmax(0,1fr)_minmax(0,1fr)]" : "min-h-[280px]")}>
        {/* Changes + commit */}
        <div className="flex min-h-0 min-w-0 flex-col border-r border-line-soft @max-2xl:border-r-0 @max-2xl:border-b">
          <div className={cn("min-h-0 flex-1 overflow-y-auto py-1", !full && "max-h-80")}>
            {status.files.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-4 py-5 text-center">
                <span className="grid size-9 place-items-center rounded-full bg-success/10 text-success"><Check size={19} /></span>
                <strong className="text-[13px] font-medium text-fg">Sin cambios pendientes</strong>
                <span className="text-xs text-muted">{status.lastCommit ? "Los archivos coinciden con el último commit." : "Aún no hay archivos para confirmar."}</span>
              </div>
            ) : (
              <>
                {section("Conflictos", conflicts, false)}
                {section("Preparados", staged, true)}
                {section("Cambios", changes, false)}
              </>
            )}
          </div>
          {(status.files.length > 0 || mergeMsg) && <div className="shrink-0 border-t border-line-soft p-3">
            <textarea
              ref={messageBox}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && hasMod(e)) {
                  e.preventDefault();
                  // ⌘⇧↵ = push. ⌘↵ commits; with nothing to commit (empty message) it pushes what's ahead.
                  if (e.shiftKey || (!message.trim() && status.ahead > 0)) void push();
                  else commit();
                }
              }}
              placeholder={`Mensaje de commit`}
              rows={2}
              className="w-full resize-none rounded-md bg-bg px-2.5 py-2 text-[12.5px] text-fg outline-none placeholder:text-faint focus:ring-1 focus:ring-fg/30"
            />
            <button
              disabled={rebasing || !message.trim() || (status.files.length === 0 && !mergeMsg) || conflicts.length > 0 || !!busy}
              onClick={commit}
              className="mt-2 flex h-8 w-full items-center justify-center gap-2 rounded-lg bg-fg text-[12.5px] font-medium text-bg hover:bg-fg/85 disabled:bg-surface disabled:text-faint"
            >
              {busy === "commit" ? <Loader2 size={13} className="animate-spin" /> : <GitCommitHorizontal size={14} />}
              {mergeMsg ? (conflicts.length ? `Resolve ${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"} first` : "Commit merge") : staged.length ? `Confirmar preparados (${staged.length})` : `Preparar y confirmar (${changes.length})`}
              <Kbd>{modKey}↵</Kbd>
            </button>
          </div>}
        </div>

        {/* Diff / history */}
        <div className={cn("min-w-0", full && "min-h-0 overflow-y-auto")}>
          <AnimatePresence mode="wait">
            {selected && diff !== null ? (
              <motion.div key={selected.path + selected.staged} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
                <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line-soft px-4 py-1.5 font-mono text-[11px] text-muted">
                  <span className="min-w-[8rem] flex-1 truncate" title={selected.path}>{selected.path}</span>
                  <span className="shrink-0 whitespace-nowrap text-faint">{selected.staged ? "staged" : selected.untracked ? "new file" : "working tree"}</span>
                  <span className="ml-auto flex shrink-0 gap-1.5">
                    <button onClick={() => void openFile(path, selected.path)} className="flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded px-2 font-sans text-[11px] text-fg hover:bg-surface bg-surface-2/60">
                      <FileCode2 size={11} /> Abrir
                    </button>
                  </span>
                </div>
                <div className={cn("overflow-auto py-1", full ? "max-h-[calc(100vh-14rem)]" : "max-h-[420px]")}>
                  <DiffView diff={diff} />
                </div>
              </motion.div>
            ) : (
              <motion.div key="log" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="py-2">
                <div className="px-5 py-2 text-xs font-medium text-muted">Commits recientes</div>
                {log.length === 0 && <div className="px-4 py-3 text-[12px] text-muted">Aún no hay commits.</div>}
                {log.map((c) => (
                  <button key={c.hash} onClick={() => (full ? showCommit(c.hash) : undefined)} className={cn("flex min-h-11 w-full items-center gap-3 px-5 text-left text-[13px]", full && "hover:bg-surface/50")}>
                    <GitCommitHorizontal size={16} className="shrink-0 text-muted" /><span className="font-mono text-[11px] text-muted">{c.short}</span>
                    <span className="flex min-w-0 flex-1 items-center gap-1.5"><span className="truncate text-fg-2" title={c.subject}>{c.subject}</span><RefChips refs={c.refs} /></span>
                    <span className="max-w-32 truncate text-xs text-muted">{c.author}</span>
                    <span className="shrink-0 whitespace-nowrap text-right text-xs text-muted">{timeAgo(c.time)}</span>
                  </button>
                ))}
                <div className="flex items-center gap-3 px-4 pt-2 text-[11px] text-faint">
                  {full && <button onClick={() => showCommit(null)} className="text-fg-2 underline-offset-2 hover:text-fg hover:underline">Ver historial completo →</button>}
                  {status.files.length > 0 && <span>Selecciona un archivo para ver los cambios.</span>}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      </>)}
    </div>
  );
}
