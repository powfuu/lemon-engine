import { ChevronLeft, ChevronRight, CloudDownload, Workflow } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { branchService, gitMore, type Branch, type FlowConfig, type FlowKind } from "../../services/git";
import { useGitRun } from "../../features/git/gitRun";
import { useGit } from "../../features/git/gitStore";
import { cn } from "../../lib/cn";
import { Select } from "../ui/Select";
import { GitButton, TextInput } from "./ui";
import { RemotesSection } from "./RemotesSection";
import { BranchList } from "./BranchList";

/** QA / testing branches (release/QA-USER, qa_user, test-qa…) aren't meant to be "finished". */
export const isQaBranch = (b: string) => /(^|[/_.-])(qa|uat|test(ing)?)([/_.-]|$)|qa[-_ ]?user/i.test(b);

const REMOTE_PAGE = 25;

const FLOW: { kind: FlowKind; from: "develop" | "main"; hint: string }[] = [
  { kind: "feature", from: "develop", hint: "Trabajo nuevo" },
  { kind: "bugfix", from: "develop", hint: "Corrección en develop" },
  { kind: "release", from: "develop", hint: "Preparar una versión" },
  { kind: "hotfix", from: "main", hint: "Corrección urgente en producción" },
];

/** Local + remote branches with switch/merge/rename/delete, new branch from any base, and git flow. */
export function BranchesView({ repo }: { repo: string }) {
  const status = useGit((g) => g.byPath[repo]);
  const current = status?.branch ?? null;
  const [local, setLocal] = useState<Branch[]>([]);
  const [remote, setRemote] = useState<string[]>([]);
  const [flow, setFlow] = useState<FlowConfig | null>(null);
  const [name, setName] = useState("");
  const [base, setBase] = useState("");
  const [q, setQ] = useState("");
  const { busy, run } = useGitRun(repo);
  // One row's actions at a time: CSS :hover can stick on several rows in WebKit after scrolling.
  const [hot, setHot] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  // A new filter starts from the first page.
  useEffect(() => setPage(0), [q]);

  const reload = () => {
    void branchService.list(repo).then(setLocal).catch(() => setLocal([]));
    void gitMore.remoteBranches(repo).then(setRemote).catch(() => setRemote([]));
    void gitMore.flowConfig(repo).then(setFlow).catch(() => setFlow(null));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reload, [repo, current, status?.lastCommit?.hash]);
  // Like Sourcetree: fetch quietly when opened so ↑/↓ counts are current (never prompts).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void gitMore.fetch(repo).then(reload, () => undefined), [repo]);
  const act = <T,>(label: string, fn: () => Promise<T>, ok?: string | ((r: T) => string)) => run(label, fn, ok).then(reload);

  const needle = q.trim().toLowerCase();
  const localShown = local.filter((b) => b.name.toLowerCase().includes(needle));
  const localNames = new Set(local.map((b) => b.name));
  const remoteShown = remote.filter((r) => r.toLowerCase().includes(needle) && !localNames.has(r.split("/").slice(1).join("/")));
  const remotePage = Math.min(page, Math.max(0, Math.ceil(remoteShown.length / REMOTE_PAGE) - 1));
  const create = () => name.trim() && void act("create branch", () => gitMore.createBranch(repo, name.trim(), base || null, true), `Created ${name.trim()}`).then(() => setName(""));

  return (
    <div className="h-full overflow-y-auto">
      {/* New branch */}
      <section className="border-b border-line-soft px-4 py-3">
        <div className="mb-2 term-heading">Nueva rama</div>
        <div className="flex flex-wrap items-center gap-2">
          <TextInput value={name} onChange={setName} onEnter={create} placeholder="feature/my-change" className="w-60" />
          <span className="text-[11px] text-faint">desde</span>
          <Select
            ariaLabel="Base branch"
            className="w-52 font-mono"
            value={base}
            onChange={setBase}
            options={[{ value: "", label: `${current ?? "HEAD"} (actual)` }, ...local.filter((b) => !b.current).map((b) => ({ value: b.name, label: b.name, group: "Local" })), ...remote.map((r) => ({ value: r, label: r, group: "Remote" }))]}
          />
          <GitButton primary disabled={!name.trim() || !!busy} onClick={create}>crear y cambiar</GitButton>
        </div>
      </section>

      {/* Git flow */}
      <section className="border-b border-line-soft px-4 py-3">
        <div className="mb-2 flex items-center gap-2 term-heading">
          <Workflow size={11} /> git flow
          {flow && <span className="font-mono normal-case tracking-normal text-faint">main: {flow.main} · develop: {flow.develop ?? "— (created on first start)"}</span>}
        </div>
        <FlowStart repo={repo} busy={!!busy} onStart={(kind, n) => act(`start ${kind}`, () => gitMore.flowStart(repo, kind, n), (b) => `Started ${b}`)} flow={flow} />
        {current && /^(feature|bugfix|release|hotfix)\//.test(current) && !isQaBranch(current) && (
          <FlowFinish branch={current} busy={!!busy} flow={flow} onFinish={(tag) => act("finish", () => gitMore.flowFinish(repo, current, tag), (into) => `Finished ${current} → ${into}`)} />
        )}
      </section>

      <RemotesSection repo={repo} />

      {/* Branch lists */}
      <section className="px-4 py-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="term-heading">Ramas</span>
          <TextInput value={q} onChange={setQ} placeholder="filtrar" className="ml-auto w-40" />
          <GitButton disabled={!!busy} onClick={() => void act("fetch", () => gitMore.fetch(repo), "Fetched all remotes")}>
            <CloudDownload size={11} /> fetch
          </GitButton>
        </div>
        <BranchList repo={repo} branches={localShown} current={current} busy={!!busy} act={act} />
        <div onMouseLeave={() => setHot(null)} className="mt-3 divide-y divide-line-soft rounded-lg border border-line-soft empty:hidden">
          {remoteShown.length > 0 && <div className="bg-bg px-3 py-1 term-heading">solo remotas</div>}
          <AnimatePresence initial={false}>
          {remoteShown.slice(remotePage * REMOTE_PAGE, (remotePage + 1) * REMOTE_PAGE).map((r) => (
            <motion.div
              key={r}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
              className="overflow-hidden"
            >
            <div onMouseEnter={() => setHot(r)} onFocus={() => setHot(r)} className="group flex min-h-8 items-center gap-2 px-3 py-1">
              <span className="w-3" />
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-muted">{r}</span>
              <span className={hot === r ? "" : "invisible"}>
                <GitButton disabled={!!busy} onClick={() => void act("checkout", () => gitMore.checkoutRemote(repo, r), (b) => `Cambiado a ${b}`)}>checkout</GitButton>
              </span>
            </div>
            </motion.div>
          ))}
          </AnimatePresence>
          {remoteShown.length > REMOTE_PAGE && (() => {
            const pages = Math.ceil(remoteShown.length / REMOTE_PAGE);
            const at = remotePage;
            const btn = "grid h-6 min-w-6 place-items-center rounded px-1.5 disabled:opacity-30";
            return (
              <div className="flex items-center justify-between gap-3 px-3 py-1.5 font-mono text-[11px] text-faint">
                <span>{at * REMOTE_PAGE + 1}–{Math.min((at + 1) * REMOTE_PAGE, remoteShown.length)} of {remoteShown.length}</span>
                <span className="flex items-center gap-0.5">
                  <button disabled={at === 0} onClick={() => setPage(at - 1)} title="Página anterior" className={cn(btn, "hover:bg-surface hover:text-fg")}><ChevronLeft size={12} /></button>
                  {Array.from({ length: pages }, (_, i) => i)
                    .filter((i) => i === 0 || i === pages - 1 || Math.abs(i - at) <= 1)
                    .map((i, k, list) => (
                      <span key={i} className="flex items-center">
                        {k > 0 && i - list[k - 1]! > 1 && <span className="px-1">…</span>}
                        <button onClick={() => setPage(i)} className={cn(btn, i === at ? "bg-surface-2 text-fg" : "hover:bg-surface hover:text-fg")}>{i + 1}</button>
                      </span>
                    ))}
                  <button disabled={at >= pages - 1} onClick={() => setPage(at + 1)} title="Página siguiente" className={cn(btn, "hover:bg-surface hover:text-fg")}><ChevronRight size={12} /></button>
                </span>
              </div>
            );
          })()}
        </div>
      </section>
    </div>
  );
}

function FlowStart({ busy, onStart, flow }: { repo: string; busy: boolean; onStart: (kind: FlowKind, name: string) => Promise<unknown>; flow: FlowConfig | null }) {
  const [kind, setKind] = useState<FlowKind>("feature");
  const [name, setName] = useState("");
  const def = FLOW.find((f) => f.kind === kind)!;
  const from = def.from === "main" ? flow?.main ?? "main" : flow?.develop ?? "develop";
  const start = () => name.trim() && void onStart(kind, name.trim()).then(() => setName(""));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex rounded-md bg-bg p-0.5">
        {FLOW.map((f) => (
          <button key={f.kind} title={f.hint} onClick={() => setKind(f.kind)} className={cn("h-6 rounded px-2 font-mono text-[11px]", kind === f.kind ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>
            {f.kind}
          </button>
        ))}
      </div>
      <span className="font-mono text-[12px] text-faint">{kind}/</span>
      <TextInput value={name} onChange={setName} onEnter={start} placeholder={kind === "release" || kind === "hotfix" ? "1.4.0" : "UAAPT-1234-name"} className="w-52" />
      <span className="text-[11px] text-faint">from {from}</span>
      <GitButton primary disabled={!name.trim() || busy} onClick={start}>iniciar</GitButton>
    </div>
  );
}

function FlowFinish({ branch, busy, flow, onFinish }: { branch: string; busy: boolean; flow: FlowConfig | null; onFinish: (tag: boolean) => Promise<unknown> }) {
  const kind = branch.split("/")[0];
  const versioned = kind === "release" || kind === "hotfix";
  const [tag, setTag] = useState(true);
  const develop = flow?.develop ?? "develop";
  const into = versioned ? `${flow?.main ?? "main"} + ${develop}` : develop;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg bg-surface/60 px-4 py-3 text-[12px]">
      <div className="min-w-0 space-y-0.5 leading-relaxed">
        <div className="text-fg-2">Estás en <span className="font-mono text-fg">{branch}</span></div>
        <div className="text-[11.5px] text-faint">Finish merges it (--no-ff) into {into}, then deletes it.</div>
      </div>
      {versioned && (
        <label className="flex items-center gap-1.5 text-[11.5px] text-fg-2">
          <input type="checkbox" checked={tag} onChange={(e) => setTag(e.target.checked)} className="accent-fg" /> tag {branch.split("/").slice(1).join("/")}
        </label>
      )}
      <span className="ml-auto"><GitButton primary disabled={busy} onClick={() => void onFinish(versioned && tag)}>finish {kind}</GitButton></span>
    </div>
  );
}
