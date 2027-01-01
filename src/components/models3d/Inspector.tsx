import { AlertTriangle, CircleX, ImagePlus, Info, RotateCcw, Wand2, X } from "lucide-react";
import { AnimatePresence } from "framer-motion";
import { useEffect, useState } from "react";
import { assetUrl } from "../../features/studio/assets";
import { askModel, loadModels, removeReference, resetParams, runModel, setParam, setReference } from "../../features/models3d/models3d";
import { KINDS, VIEWS, fixPrompt, modelDir, type ModelEntry, type Param, type ParamValue, type RefView, type Report, type Source3D } from "../../features/models3d/spec";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { Modal } from "../ui/Modal";
import { Select } from "../ui/Select";
import { AssetPicker } from "./AssetPicker";

const failed = (e: unknown) => toast({ kind: "error", title: "No se pudo guardar", detail: e instanceof Error ? e.message : String(e) });

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-b border-line-soft px-3 py-3">
      <div className="mb-2 flex h-5 items-center justify-between"><h3 className="term-heading">{title}</h3>{action}</div>
      {children}
    </section>
  );
}

/** Edits locally while dragging; saves and rebuilds when released. */
function ParamRow({ p, commit }: { p: Param; commit: (v: ParamValue) => void }) {
  const [v, setV] = useState<ParamValue>(p.value);
  useEffect(() => setV(p.value), [p.value]);
  const done = (x: ParamValue = v) => { if (x !== p.value) commit(x); };
  if (p.type === "bool") return (
    <label className="flex items-center justify-between py-1 text-[12px] text-fg-2">{p.label}
      <input type="checkbox" checked={!!v} onChange={(e) => { setV(e.target.checked); done(e.target.checked); }} className="size-4 accent-[var(--color-accent)]" />
    </label>
  );
  if (p.type === "choice") return (
    <div className="flex items-center justify-between gap-2 py-1 text-[12px] text-fg-2"><span className="truncate">{p.label}</span>
      <Select ariaLabel={p.label} value={String(v)} onChange={(x) => { setV(x); done(x); }} options={(p.options ?? []).map((o) => ({ value: o, label: o }))} />
    </div>
  );
  if (p.type === "color") return (
    <label className="flex items-center justify-between py-1 text-[12px] text-fg-2">{p.label}
      <span className="flex items-center gap-2 font-mono text-[11px] text-muted">{String(v)}
        <input type="color" value={String(v)} onChange={(e) => setV(e.target.value)} onBlur={() => done()} className="h-6 w-8 cursor-pointer rounded bg-transparent" />
      </span>
    </label>
  );
  const step = p.step ?? 0.01;
  return (
    <label className="block py-1 text-[12px] text-fg-2">
      <span className="flex justify-between gap-2"><span className="truncate">{p.label}</span><span className="font-mono text-[11px] text-muted">{p.type === "int" ? String(v) : Number(v).toFixed(2)}</span></span>
      <input type="range" min={p.min} max={p.max} step={step} value={Number(v)} onChange={(e) => setV(Number(e.target.value))} onPointerUp={() => done()} onKeyUp={() => done()} onBlur={() => done()} className="mt-1 w-full accent-[var(--color-accent)]" />
    </label>
  );
}

const viewOf = (file: string) => file.replace(/\.[^.]+$/, "");

function Reference({ root, m, view, label, choose }: { root: string; m: ModelEntry; view: string; label: string; choose: () => void }) {
  const file = m.refs.find((f) => viewOf(f) === view);
  const [url, setUrl] = useState("");
  useEffect(() => {
    let on = true;
    setUrl("");
    if (file) void assetUrl(root, `${modelDir(m.slug)}/refs/${file}`).then((u) => { if (on) setUrl(`${u}&s=${m.source}`); });
    return () => { on = false; };
  }, [root, m.slug, m.source, file]);
  return (
    <div className="relative">
      <button onClick={choose} title={file ? `Cambiar: ${label}` : `Añadir: ${label}`} aria-label={`Referencia: ${label}`} className="grid h-20 w-full place-items-center overflow-hidden rounded-md bg-bg text-faint hover:text-fg-2">
        {url ? <img src={url} alt="" className="h-20 w-full object-contain" /> : <span className="flex flex-col items-center gap-1 text-[10.5px]"><ImagePlus size={13} />{label}</span>}
      </button>
      {file && <button onClick={() => void removeReference(root, m.slug, view, m.refs).then(() => rebuilt(root, m.slug), failed)} title="Quitar referencia" className="absolute right-1 top-1 rounded bg-black/70 p-0.5 text-fg"><X size={10} /></button>}
    </div>
  );
}

const rebuilt = (root: string, slug: string) => loadModels(root).then(() => runModel(root, slug, "build")).catch(failed);

function References({ root, m }: { root: string; m: ModelEntry }) {
  const [picking, setPicking] = useState<{ view: string | null }>();
  const close = () => setPicking(undefined);
  const use = (from: File | Source3D) => { const view = picking!.view; close(); void setReference(root, m.slug, view, from, m.refs).then(() => rebuilt(root, m.slug), failed); };
  return (
    <>
      <div className="grid grid-cols-2 gap-1.5">
        {(Object.keys(VIEWS) as RefView[]).map((v) => <Reference key={v} root={root} m={m} view={v} label={VIEWS[v]} choose={() => setPicking({ view: v })} />)}
        {m.refs.map(viewOf).filter((v) => !(v in VIEWS)).map((v) => <Reference key={v} root={root} m={m} view={v} label="Libre" choose={() => setPicking({ view: v })} />)}
        <Reference root={root} m={m} view="" label="Otra" choose={() => setPicking({ view: null })} />
      </div>
      <AnimatePresence>{picking && <Modal title="Elige la referencia" onClose={close} width={660}><AssetPicker root={root} only="reference" views3d={!(picking.view && picking.view in VIEWS)} onBack={close} onPick={use} onUpload={use} /></Modal>}</AnimatePresence>
    </>
  );
}

const ICON = { error: <CircleX size={13} className="mt-0.5 shrink-0 text-error" />, warning: <AlertTriangle size={13} className="mt-0.5 shrink-0 text-warning" />, info: <Info size={13} className="mt-0.5 shrink-0 text-muted" /> };

/** Properties of the model: what was built, its problems, its parameters and its references. */
export function Inspector({ root, model, report, error }: { root: string; model: ModelEntry; report: Report | null; error?: Report }) {
  const issues = report?.issues ?? [];
  const fixable = error ?? (issues.some((i) => i.level !== "info") ? report : null);
  return (
    <div>
      <Section title="Informe" action={fixable && <button onClick={() => askModel(root, model.slug, fixPrompt(model.slug, fixable))} className="flex h-6 items-center gap-1 rounded px-1.5 text-[11.5px] text-accent hover:bg-surface-2"><Wand2 size={12} /> Corregir con IA</button>}>
        {error ? (
          <div className="selectable text-[12px] leading-relaxed text-fg-2">
            <div className="flex gap-1.5">{ICON.error}<span>{error.line ? `Línea ${error.line}: ` : ""}{error.error}</span></div>
            {error.code && <code className="mt-1.5 block overflow-x-auto rounded bg-bg px-2 py-1 font-mono text-[11px] text-muted">{error.code}</code>}
          </div>
        ) : report?.stats ? (
          <>
            <dl className="grid grid-cols-2 gap-y-1 text-[12px]">
              <dt className="text-muted">Tipo</dt><dd className="text-right text-fg-2">{report.kind ? KINDS[report.kind] : ""}</dd>
              <dt className="text-muted">Triángulos</dt><dd className="text-right font-mono text-[11.5px] text-fg-2">{report.stats.triangles.toLocaleString("es")}</dd>
              <dt className="text-muted">Alto</dt><dd className="text-right font-mono text-[11.5px] text-fg-2">{report.stats.size[2].toFixed(2)} m</dd>
              <dt className="text-muted">Ancho × fondo</dt><dd className="text-right font-mono text-[11.5px] text-fg-2">{report.stats.size[0].toFixed(2)} × {report.stats.size[1].toFixed(2)}</dd>
              {report.compare?.map((c) => <div key={c.view} className="col-span-2 flex justify-between"><dt className="text-muted">Parecido · {VIEWS[c.view as RefView]}</dt><dd className="font-mono text-[11.5px] text-fg-2">{c.match == null ? "sin silueta" : `${Math.round(c.match * 100)} %`}</dd></div>)}
            </dl>
            <ul className="mt-2 flex flex-col gap-1.5">
              {issues.map((i) => <li key={i.code + i.message} title={i.fix} className="flex gap-1.5 text-[11.5px] leading-snug text-fg-2">{ICON[i.level]}{i.message}</li>)}
              {!issues.length && <li className="text-[11.5px] text-success">Sin errores ni avisos</li>}
            </ul>
          </>
        ) : <p className="text-[12px] text-faint">Aún sin construir.</p>}
      </Section>
      {!!report?.params?.length && (
        <Section title="Parámetros" action={report.params.some((p) => p.value !== p.default) && <button onClick={() => void resetParams(root, model.slug).catch(failed)} title="Volver a los valores del modelo" className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"><RotateCcw size={12} /></button>}>
          <div className={cn(!!error && "opacity-60")}>{report.params.map((p) => <ParamRow key={p.name} p={p} commit={(v) => void setParam(root, report, p.name, v).catch(failed)} />)}</div>
        </Section>
      )}
      <Section title="Referencias">
        <References root={root} m={model} />
      </Section>
    </div>
  );
}
