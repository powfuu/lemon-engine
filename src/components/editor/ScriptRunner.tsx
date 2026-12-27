import { Check, Eye, FlaskConical, Loader2, Play, Search, Square, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { ensureGodot } from "../../features/installer/installer";
import { exec, fs } from "../../services/workspace";
import { isWindows } from "../../lib/platform";
import { cn } from "../../lib/cn";
import { useGodot } from "../../features/godot/godotStore";
import { useUi } from "../../stores/uiStore";

/** Scripts Godot can run on their own with `--script` (tests, tools): they extend SceneTree or MainLoop. */
export const runnableScript = (file: string, text: string | undefined) =>
  /\.gd$/i.test(file) && !!text && /^\s*extends\s+(SceneTree|MainLoop)\b/m.test(text.replace(/^\uFEFF/, ""));

/** Worth opening in a window: it keeps running (no quit()) or waits for frames while it draws.
 *  Tests that check everything in one frame and quit() would only flash a window. */
export const watchableScript = (text: string | undefined) =>
  !!text && (!/\bquit\s*\(/.test(text) || /\bawait\b/.test(text));

/** The viewer of a test in tools/: visor_<name>.gd, or one that starts like it
 *  (tests/lancer.gd → tools/visor_lancero.gd). */
export function viewerFor(test: string, files: string[]): string | null {
  const name = test.split("/").pop()!.replace(/\.gd$/i, "").toLowerCase();
  const viewers = files.filter((f) => /^tools\/visor_[^/]+\.gd$/i.test(f));
  const base = (f: string) => f.slice(12, -3).toLowerCase();
  return viewers.find((f) => base(f) === name)
    ?? viewers.filter((f) => base(f).startsWith(name) || name.startsWith(base(f))).sort((a, b) => a.length - b.length)[0]
    ?? null;
}

interface Run {
  id: string;
  out: string;
  status: "running" | "ok" | "failed" | "stopped";
  code: number | null;
  ms: number;
}

/** Last run per file, so the output stays when you switch tabs and come back. */
const useRuns = create<Record<string, Run>>()(() => ({}));

// Godot prints colours for terminals: drop them in the panel.
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r\n?/g, "\n");
const quote = (s: string) => `'${s.replace(/'/g, isWindows ? "''" : "'\\''")}'`;

async function start(key: string, root: string, file: string) {
  const id = `script-${Date.now()}`;
  const started = performance.now();
  useRuns.setState({ [key]: { id, out: "", status: "running", code: null, ms: 0 } });
  const patch = (p: Partial<Run>) => {
    const cur = useRuns.getState()[key];
    if (cur?.id === id) useRuns.setState({ [key]: { ...cur, ...p } });
  };
  try {
    const godot = await ensureGodot();
    const script = `res://${file.replace(/\\/g, "/")}`;
    // Same as the project's README: godot --headless --path . --script tests/x.gd
    const flags = "--headless --path .";
    const command = isWindows
      ? `& $env:GODOT ${flags} --script ${quote(script)}; exit $LASTEXITCODE`
      : `"$GODOT" ${flags} --script ${quote(script)}`;
    patch({ out: `$ godot ${flags} --script ${script}\n\n` });
    const r = await exec.run({ game: root, studio: null }, "", command, 600, id, godot, (chunk) => {
      const cur = useRuns.getState()[key];
      if (cur?.id === id) patch({ out: cur.out + plain(chunk) });
    });
    const status = r.killed ? "stopped" : r.code === 0 && !r.timed_out ? "ok" : "failed";
    patch({ status, code: r.code, ms: performance.now() - started, ...(r.timed_out ? { out: (useRuns.getState()[key]?.out ?? "") + "\n[Tiempo agotado: 10 min]\n" } : {}) });
  } catch (e) {
    patch({ status: "failed", out: (useRuns.getState()[key]?.out ?? "") + `\n${String(e)}\n`, ms: performance.now() - started });
  }
}

/** Opens the Tests tab and runs the script there, embedded like the game. */
function watch(root: string, file: string) {
  const g = useGodot.getState();
  if (g.gameRoot !== root) void g.open(root).then(() => useGodot.getState().runScript(file));
  else void g.runScript(file);
  useUi.getState().openDoc({ kind: "tests" });
}

/** "Ejecutar" for a runnable .gd: runs it headless with the project's Godot and shows the output live. */
/** What "Ver" shows for this file: the script itself when it draws over time, or for a test that
 *  only checks (one frame, then quit) its viewer next to it: tests/lancer.gd → tools/visor_lancero.gd. */
function useWatchTarget(root: string, file: string, text: string | undefined) {
  const [viewer, setViewer] = useState<string | null>(null);
  const self = watchableScript(text);
  useEffect(() => {
    setViewer(null);
    if (self) return;
    let live = true;
    void invoke<string[]>("project_files", { root }).then((l) => {
      const candidate = viewerFor(file, l.map((f) => f.replace(/\\/g, "/")));
      if (candidate) return fs.read({ game: root, studio: null }, candidate).then((r) => live && runnableScript(candidate, r.text) && setViewer(candidate));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [root, file, self]);
  return self ? file : viewer ?? file;
}

export function RunButton({ root, file, text }: { root: string; file: string; text?: string }) {
  const key = `${root}::${file}`;
  const run = useRuns((s) => s[key]);
  const running = run?.status === "running";
  const target = useWatchTarget(root, file, text);
  return running ? (
    <button onClick={() => void exec.kill(run.id)} title="Detener" className="flex items-center gap-1 rounded bg-error/15 px-1.5 py-0.5 text-error hover:bg-error/25">
      <Square size={11} /> Detener
    </button>
  ) : (
    <>
      {target && <button onClick={() => watch(root, target)} title={target === file ? "Abrirlo en Godot en la pestaña Tests" : `Ver las animaciones en la pestaña Tests (${target})`} className="flex items-center gap-1 rounded bg-surface-2 px-1.5 py-0.5 text-fg-2 hover:text-fg">
        <Eye size={11} /> Ver
      </button>}
      <button onClick={() => void start(key, root, file)} title="Ejecutar sin ventana y ver la salida (pruebas)" className="flex items-center gap-1 rounded bg-accent/15 px-1.5 py-0.5 text-accent hover:bg-accent/25">
        <Play size={11} /> Ejecutar
      </button>
    </>
  );
}

/** Output of the last run of this file, docked under the code. */
export function RunOutput({ root, file }: { root: string; file: string }) {
  const key = `${root}::${file}`;
  const run = useRuns((s) => s[key]);
  const pre = useRef<HTMLPreElement>(null);
  const [stick, setStick] = useState(true);
  useEffect(() => { if (stick && pre.current) pre.current.scrollTop = pre.current.scrollHeight; }, [run?.out, stick]);
  if (!run) return null;
  const label = { running: "Ejecutando…", ok: "Correcto", failed: run.code !== null ? `Falló (código ${run.code})` : "Falló", stopped: "Detenido" }[run.status];
  return (
    <div className="flex h-[38%] min-h-32 shrink-0 flex-col border-t border-line bg-term">
      <div className="flex h-7 shrink-0 items-center gap-2 border-b border-line-soft px-3 text-[11.5px]">
        {run.status === "running" && <Loader2 size={12} className="animate-spin text-muted" />}
        <span className={cn("font-medium", run.status === "ok" ? "text-success" : run.status === "failed" ? "text-error" : "text-muted")}>{label}</span>
        {run.status !== "running" && <span className="text-faint">{(run.ms / 1000).toFixed(1)} s</span>}
        <div className="flex-1" />
        {run.status !== "running" && (
          <button onClick={() => useRuns.setState((s) => { const n = { ...s }; delete n[key]; return n; }, true)} title="Cerrar salida" className="rounded p-0.5 text-muted hover:text-fg"><X size={13} /></button>
        )}
      </div>
      <pre
        ref={pre}
        onScroll={(e) => { const el = e.currentTarget; setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 24); }}
        className="selectable min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[11.5px] leading-5 text-fg-2"
      >
        {run.out || " "}
      </pre>
    </div>
  );
}

/** The Tests tab filter: kept when you leave the tab and come back. */
const useTestsFilter = create<{ q: string }>()(() => ({ q: "" }));

/** "hace 5 min", "hace 2 h", "hace 3 d", then the date. */
function ago(ms: number) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return "ahora";
  if (m < 60) return `hace ${m} min`;
  if (m < 60 * 24) return `hace ${Math.round(m / 60)} h`;
  if (m < 60 * 24 * 14) return `hace ${Math.round(m / 1440)} d`;
  return new Date(ms).toLocaleDateString();
}

/** Tests tab home: every test (tests/*.gd) and viewer (tools/*.gd) of the project, ready to run. */
export function TestsList({ root }: { root: string }) {
  const [listed, setListed] = useState<[string, number][] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const q = useTestsFilter((s) => s.q);
  const runs = useRuns();
  useEffect(() => {
    let live = true;
    const load = () => void invoke<[string, number][]>("test_scripts", { root }).then((l) => live && setListed(l), () => live && setListed([]));
    setListed(null);
    load();
    // New tests the agent writes show up on top without leaving the tab.
    const t = window.setInterval(load, 4000);
    return () => { live = false; window.clearInterval(t); };
  }, [root]);
  if (!listed) return <div className="p-6 text-[12.5px] text-faint">Buscando pruebas…</div>;
  const files = listed.map(([f]) => f); // newest first
  const when = new Map(listed);
  const needle = q.trim().toLowerCase();
  const shown = (f: string) => !needle || f.toLowerCase().includes(needle);
  const tests = files.filter((f) => f.startsWith("tests/") && shown(f));
  const viewers = new Set(files.filter((f) => f.startsWith("tools/") && shown(f)));
  const viewerOf = (f: string) => viewerFor(f, files);
  const key = (f: string) => `${root}::${f}`;
  const runAll = async () => {
    setAll(true);
    for (const f of tests) await start(key(f), root, f); // the ones the filter shows
    setAll(false);
  };
  const done = tests.map((f) => runs[key(f)]).filter((r) => r && r.status !== "running");
  const failed = done.filter((r) => r!.status === "failed").length;
  if (!files.length) {
    return (
      <div className="grid h-full place-items-center p-6 text-center text-[12.5px] text-faint">
        <div><FlaskConical size={22} className="mx-auto mb-2 text-muted" />Este proyecto no tiene pruebas en <span className="font-mono">tests/</span> ni visores en <span className="font-mono">tools/</span>.</div>
      </div>
    );
  }
  const Row = ({ f }: { f: string }) => {
    const r = runs[key(f)];
    const viewer = f.startsWith("tools/") ? f : viewerOf(f) ?? f;
    return (
      <div className="border-b border-line-soft">
        <div className="group flex h-8 items-center gap-2 px-3 text-[12px]">
          <span className="w-4 shrink-0 text-center">
            {r?.status === "running" ? <Loader2 size={12} className="animate-spin text-muted" /> : r?.status === "ok" ? <Check size={13} className="text-success" /> : r?.status === "failed" ? <X size={13} className="text-error" /> : null}
          </span>
          <button onClick={() => r && setOpen(open === f ? null : f)} className={cn("min-w-0 flex-1 truncate text-left font-mono", r ? "text-fg hover:underline" : "text-fg-2")} title={r ? "Ver la salida" : f}>{f.split("/").pop()}</button>
          {r && r.status !== "running" ? <span className="text-[11px] text-faint">{(r.ms / 1000).toFixed(1)} s</span> : <span className="text-[11px] text-faint" title={new Date(when.get(f) ?? 0).toLocaleString()}>{ago(when.get(f) ?? 0)}</span>}
          {viewer && <button onClick={() => watch(root, viewer)} title={viewer === f ? "Abrirlo en Godot aquí" : `Ver las animaciones (${viewer})`} className="flex items-center gap-1 rounded bg-surface-2 px-1.5 py-0.5 text-fg-2 hover:text-fg"><Eye size={11} /> Ver</button>}
          {f.startsWith("tests/") && (r?.status === "running"
            ? <button onClick={() => void exec.kill(r.id)} className="flex items-center gap-1 rounded bg-error/15 px-1.5 py-0.5 text-error hover:bg-error/25"><Square size={11} /> Detener</button>
            : <button onClick={() => { setOpen(f); void start(key(f), root, f); }} className="flex items-center gap-1 rounded bg-accent/15 px-1.5 py-0.5 text-accent hover:bg-accent/25"><Play size={11} /> Ejecutar</button>)}
        </div>
        {open === f && r && <pre className="selectable max-h-72 overflow-auto whitespace-pre-wrap break-words bg-term px-3 py-2 font-mono text-[11.5px] leading-5 text-fg-2">{r.out || " "}</pre>}
      </div>
    );
  };
  return (
    <div data-resize-hold className="absolute inset-0 overflow-auto">
      <div className="sticky top-0 z-20 flex h-10 items-center gap-2 border-b border-line bg-bg px-3">
        <Search size={13} className="shrink-0 text-faint" />
        <input
          value={q}
          onChange={(e) => useTestsFilter.setState({ q: e.target.value })}
          onKeyDown={(e) => { if (e.key === "Escape") useTestsFilter.setState({ q: "" }); }}
          placeholder="Filtrar pruebas y visores…"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-[12.5px] text-fg outline-none placeholder:text-faint"
        />
        {q && <button onClick={() => useTestsFilter.setState({ q: "" })} title="Borrar filtro" className="rounded p-0.5 text-muted hover:text-fg"><X size={13} /></button>}
      </div>
      {!tests.length && !viewers.size && <div className="p-6 text-center text-[12.5px] text-faint">Nada coincide con «{q}».</div>}
      {tests.length > 0 && (
        <>
          <div className="sticky top-10 z-10 flex h-9 items-center gap-2 border-b border-line bg-bg px-3 text-[12px]">
            <span className="font-medium text-fg">Pruebas</span>
            <span className="text-faint">{tests.length}</span>
            {done.length > 0 && <span className={failed ? "text-error" : "text-success"}>{failed ? `${failed} fallaron` : `${done.length} correctas`}</span>}
            <div className="flex-1" />
            <button disabled={all} onClick={() => void runAll()} className="flex items-center gap-1 rounded bg-accent/15 px-2 py-0.5 text-accent hover:bg-accent/25 disabled:opacity-50">{all ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />} {all ? "Ejecutando…" : "Ejecutar todas"}</button>
          </div>
          {tests.map((f) => <Row key={f} f={f} />)}
        </>
      )}
      {viewers.size > 0 && (
        <>
          <div className="flex h-9 items-center gap-2 border-b border-line px-3 text-[12px]"><span className="font-medium text-fg">Visores</span><span className="text-faint">se ven aquí mismo</span></div>
          {[...viewers].map((f) => <Row key={f} f={f} />)}
        </>
      )}
    </div>
  );
}
