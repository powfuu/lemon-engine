import { ChevronDown, Bone, Box, Copy, Gamepad2, Grid3x3, Hammer, Loader2, Pause, Play, Plus, Rotate3d, Square, Trash2, Triangle } from "lucide-react";
import { AnimatePresence } from "framer-motion";
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { ensureBlender, useBlender } from "../../features/installer/installer";
import { cancelModel, duplicateModel, keyOf, loadModels, modelChat, placeModel, readReport, runModel, selectModel, trashModel, useModels } from "../../features/models3d/models3d";
import { isStale, modelDir, outDir, type ModelEntry, type Report } from "../../features/models3d/spec";
import { assetUrl } from "../../features/studio/assets";
import { useChats } from "../../features/chat/chatStore";
import { useStudio } from "../../features/studio/studio";
import { fs } from "../../services/workspace";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";
import { ContextMenu } from "../ui/ContextMenu";
import { Select } from "../ui/Select";
import { Inspector } from "./Inspector";
import { ChatView } from "../chat/ChatView";
import { useSplit } from "../../hooks/useResize";
import { NewModelDialog } from "./NewModelDialog";
import { SheetPane } from "./SheetPane";
import type { StageOptions } from "./ModelStage";

const ModelStage = lazy(() => import("./ModelStage")); // three.js loads only when a model is shown

const PANES = { stage: "3D", renders: "Renders", sprites: "Sprites", code: "Código" } as const;
type Pane = keyof typeof PANES;
const RENDERS: [string, string][] = [["views.png", "Vistas"], ["mesh.png", "Malla"], ["face.png", "Cara"], ["clips.png", "Animaciones"], ["compare.png", "Referencia, modelo y diferencia"], ["render.png", "Última vista pedida por la IA"]];
const oops = (title: string) => (e: unknown) => toast({ kind: "error", title, detail: e instanceof Error ? e.message : String(e) });

function useOut(root: string, m: ModelEntry, file: string) {
  const [url, setUrl] = useState("");
  const has = m.files.includes(file);
  useEffect(() => {
    let on = true;
    if (!has) { setUrl(""); return; }
    void assetUrl(root, `${outDir(m.slug)}/${file}`).then((u) => { if (on) setUrl(`${u}&b=${m.built}`); });
    return () => { on = false; };
  }, [root, m.slug, m.built, file, has]);
  return url;
}

function Card({ root, m, active }: { root: string; m: ModelEntry; active: boolean }) {
  const url = useOut(root, m, "views.png");
  const busy = useModels((s) => !!s.running[keyOf(root, m.slug)]);
  const modelling = useChatBusy(root, m.slug);
  const bad = useModels((s) => !!s.failed[keyOf(root, m.slug)]);
  const trash = async () => {
    if (await confirmDialog({ title: `Borrar «${m.slug}»`, message: `${modelDir(m.slug)} irá a la papelera y se borrará su chat.${m.placed ? " Lo que ya está en el juego (assets/models) no se toca." : ""}`, okLabel: "Mover a la papelera", danger: true })) await trashModel(root, m.slug).catch(oops("No se pudo borrar"));
  };
  return (
    <ContextMenu items={[
      { label: "Duplicar", icon: Copy, onSelect: () => void duplicateModel(root, m.slug).catch(oops("No se pudo duplicar")) },
      { label: "Borrar", icon: Trash2, danger: true, onSelect: () => void trash() },
    ]}>
      <button onClick={() => selectModel(root, m.slug)} aria-current={active} className={cn("flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left", active ? "bg-accent/12" : "hover:bg-surface-2")}>
        {/* The first of the four views in views.png is the front one. */}
        <span className="grid size-10 shrink-0 place-items-center rounded-md bg-surface bg-no-repeat text-faint" style={url ? { backgroundImage: `url("${url}")`, backgroundSize: "400% auto", backgroundPosition: "0 0" } : undefined}>{!url && <Box size={15} />}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] text-fg">{m.slug}</span>
          <span className={cn("block truncate text-[11px]", bad ? "text-error" : "text-faint")}>{busy ? "Construyendo…" : modelling ? "Modelando…" : bad ? "Con error" : !m.built ? "Sin construir" : isStale(m) ? "Con cambios" : m.placed ? "En el juego" : "Listo"}</span>
        </span>
        {(busy || modelling) && <Loader2 size={12} className="shrink-0 animate-spin text-accent" />}
      </button>
    </ContextMenu>
  );
}

function Renders({ root, m }: { root: string; m: ModelEntry }) {
  return <div className="flex h-full flex-col gap-4 overflow-auto p-3">{RENDERS.filter(([f]) => m.files.includes(f)).map(([f, label]) => <Render key={f} root={root} m={m} file={f} label={label} />)}{!m.files.includes("views.png") && <p className="p-8 text-center text-[12.5px] text-faint">Construye el modelo para ver sus renders.</p>}</div>;
}
function Render({ root, m, file, label }: { root: string; m: ModelEntry; file: string; label: string }) {
  const url = useOut(root, m, file);
  return <figure><figcaption className="mb-1.5 text-[11.5px] text-muted">{label}</figcaption>{url && <img src={url} alt={label} className="max-w-full rounded-lg" />}</figure>;
}

function Code({ root, m }: { root: string; m: ModelEntry }) {
  const path = `${modelDir(m.slug)}/model.py`;
  const [file, setFile] = useState<{ text: string; version: string }>();
  const [text, setText] = useState("");
  const dirty = !!file && text !== file.text;
  // Follow the AI's edits, unless the user has unsaved changes of their own.
  useEffect(() => {
    if (dirty) return;
    void fs.read({ game: root, studio: null }, path).then((r) => { setFile(r); setText(r.text); }, oops("No se pudo leer el modelo"));
  }, [root, path, m.source]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (!file) return;
    try {
      const version = await fs.write({ game: root, studio: null }, path, text, file.version);
      setFile({ text, version });
      void runModel(root, m.slug, "build");
    } catch (e) { oops("No se pudo guardar")(e); }
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line-soft px-3 text-[11.5px] text-muted">
        <span className="selectable truncate font-mono">{path}</span><div className="flex-1" />
        {dirty && <button onClick={() => setText(file!.text)} className="h-6 rounded px-2 hover:bg-surface-2 hover:text-fg">Descartar</button>}
        <button disabled={!dirty} onClick={() => void save()} className="h-6 rounded bg-surface-2 px-2.5 text-fg disabled:opacity-40">Guardar y construir</button>
      </div>
      <textarea aria-label="Código del modelo" data-no-suggest spellCheck={false} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void save(); }
          else if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); document.execCommand("insertText", false, "    "); }
        }}
        className="min-h-0 flex-1 resize-none whitespace-pre bg-term p-3 font-mono text-[12px] leading-relaxed text-fg-2 outline-none" />
    </div>
  );
}

function BlenderState() {
  const { state, error } = useBlender();
  if (state === "ready") return null;
  return (
    <div className="flex items-center gap-2 border-b border-line-soft bg-surface px-3 py-2 text-[12px] text-fg-2">
      {state === "error" ? <><span className="flex-1">Blender no está disponible: {error}</span><button onClick={() => void ensureBlender().catch(() => undefined)} className="h-6 rounded bg-surface-2 px-2.5 text-fg">Reintentar</button></>
        : <><Loader2 size={13} className="animate-spin text-accent" />{state === "installing" ? "Instalando Blender. Puedes preparar modelos mientras; se construirán al terminar." : "Buscando Blender…"}</>}
    </div>
  );
}

const useChatBusy = (root: string, slug: string) => {
  const id = useModels((s) => s.chats[keyOf(root, slug)]);
  return useChats((s) => !!(id && s.threads[id]?.busy));
};

/** Right column, all in one view: report, parameters and references above, the model's own chat below. */
function Side({ root, m, report, error }: { root: string; m: ModelEntry; report: Report | null; error?: Report }) {
  const open = useModels((s) => s.propsOpen);
  const width = useModels((s) => s.sideWidth);
  const id = useModels((s) => s.chats[keyOf(root, m.slug)]);
  const busy = useChatBusy(root, m.slug);
  const known = useChats((s) => !!(id && s.threads[id]?.model));
  useEffect(() => { if (!known) modelChat(root, m.slug); }, [root, m.slug, known]);
  const resize = useSplit("x", width, 280, 640, -1, (sideWidth) => useModels.setState({ sideWidth }));
  const problem = !!error || !!report?.issues?.some((i) => i.level !== "info");
  return (
    <>
      <div role="separator" aria-orientation="vertical" onPointerDown={resize} className="relative z-10 -mr-1.5 w-1.5 shrink-0 cursor-col-resize hover:bg-accent/60" />
      <aside style={{ width }} className="flex max-w-[50%] shrink-0 flex-col border-l border-line bg-bg-2">
        <button onClick={() => useModels.setState({ propsOpen: !open })} aria-expanded={open} className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-3 text-left text-[12.5px] font-semibold text-fg hover:bg-surface">
          <ChevronDown size={13} className={cn("text-muted transition-transform", !open && "-rotate-90")} /> Propiedades
          {problem && <span className={cn("size-1.5 rounded-full", error ? "bg-error" : "bg-warning")} title={error ? "No se construye" : "Tiene avisos"} />}
        </button>
        {open && <div className="max-h-[45%] shrink-0 overflow-y-auto border-b border-line"><Inspector root={root} model={m} report={report} error={error} /></div>}
        <div className="flex h-9 shrink-0 items-center gap-1.5 px-3 text-[12.5px] font-semibold text-fg">Chat {busy && <span className="flex items-center gap-1.5 font-normal text-muted"><Loader2 size={11} className="animate-spin text-accent" /> Modelando…</span>}</div>
        <div className="min-h-0 flex-1">{known && id && <ChatView key={id} id={id} />}</div>
      </aside>
    </>
  );
}

const START: StageOptions = { clip: "", playing: true, speed: 1, grid: true, bones: false, wire: false, spin: false };

function Detail({ root, m }: { root: string; m: ModelEntry }) {
  const key = keyOf(root, m.slug);
  const run = useModels((s) => s.running[key]);
  const error = useModels((s) => s.failed[key]);
  const [pane, setPane] = useState<Pane>("stage");
  const [report, setReport] = useState<Report | null>(null);
  const [o, setO] = useState<StageOptions>(START);
  const [glError, setGlError] = useState("");
  const [placing, setPlacing] = useState(false);
  const url = useOut(root, m, "model.glb");
  useEffect(() => {
    let on = true;
    if (m.built) void readReport(root, m.slug).then((r) => {
      if (!on || !r) return;
      setReport(r);
      // A good build made by the AI in its own process clears an older error shown here.
      useModels.setState((s) => (s.failed[key] ? { failed: Object.fromEntries(Object.entries(s.failed).filter(([k]) => k !== key)) } : s));
      setO((p) => (r.clips?.some((c) => c.name === p.clip) ? p : { ...p, clip: r.clips?.[0]?.name ?? "" }));
    });
    return () => { on = false; };
  }, [root, m.slug, m.built, key]);
  const clips = report?.clips ?? [];
  const materials = useMemo(() => report?.materials ?? [], [report]);
  const set = (p: Partial<StageOptions>) => setO((x) => ({ ...x, ...p }));

  const place = async () => {
    const sheet = pane === "sprites";
    setPlacing(true);
    try {
      let r = await placeModel(root, m.slug, sheet, false);
      if (r.conflicts.length) {
        const ok = await confirmDialog({ title: "Actualizar en el juego", message: `${r.conflicts.join(", ")} ya existe. Se sustituye por esta versión, junto con sus materiales o fotogramas. Tu escena (${r.scene}) no se toca.`, okLabel: "Actualizar" });
        if (!ok) return;
        r = await placeModel(root, m.slug, sheet, true);
      }
      useStudio.getState().bump();
      toast({ kind: "success", title: sheet ? "Sprites en el juego" : "Modelo en el juego", detail: `Usa la escena ${r.scene}` });
    } catch (e) { oops("No se pudo implementar")(e); } finally { setPlacing(false); }
  };
  const tool = (on: boolean, label: string, icon: React.ReactNode, fn: () => void) => <button onClick={fn} title={label} aria-label={label} aria-pressed={on} className={cn("grid size-7 place-items-center rounded-md", on ? "bg-surface-2 text-accent" : "text-muted hover:bg-surface-2 hover:text-fg")}>{icon}</button>;
  const canPlace = pane === "sprites" ? m.files.includes("sheet.png") : m.files.includes("model.glb") && report?.ok !== false && !error;

  return (
    <>
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="@container shrink-0 border-b border-line"><div className="flex h-10 items-center gap-1 px-2">
          <div className="flex gap-0.5" role="tablist">
            {(Object.keys(PANES) as Pane[]).map((p) => <button key={p} role="tab" aria-selected={pane === p} onClick={() => setPane(p)} className={cn("h-7 rounded-md px-2.5 text-[12px]", pane === p ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>{PANES[p]}</button>)}
          </div>
          <div className="flex-1" />
          {run
            ? <button onClick={() => cancelModel(root, m.slug)} title="Detener" className="flex h-7 items-center gap-1.5 rounded-md bg-surface-2 px-2.5 text-[12px] text-fg-2"><Loader2 size={13} className="animate-spin text-accent" /> <span className="hidden max-w-40 truncate @min-[480px]:inline">{run.step}…</span> <Square size={10} fill="currentColor" /></button>
            : <button title="Construir" aria-label="Construir" onClick={() => void runModel(root, m.slug, "build")} className={cn("flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] hover:bg-surface-2", isStale(m) ? "text-accent" : "text-fg-2")}><Hammer size={13} /> <span className="hidden @min-[480px]:inline">Construir</span></button>}
          <button onClick={() => void place()} disabled={!canPlace || placing || !!run} aria-label="Implementar" title={pane === "sprites" ? "Añade la spritesheet y su escena 2D al juego" : "Añade el .glb y su escena 3D al juego"} className="btn-primary flex h-7 items-center gap-1.5 rounded-md px-3 text-[12px] disabled:opacity-40">{placing ? <Loader2 size={13} className="animate-spin" /> : <Gamepad2 size={13} />} <span className="hidden @min-[400px]:inline">{pane === "sprites" ? "Implementar sprites" : "Implementar"}</span></button>
        </div></div>
        <div className="relative min-h-0 flex-1">
          {pane === "renders" ? <Renders root={root} m={m} /> : pane === "code" ? <Code root={root} m={m} /> : pane === "sprites" ? <SheetPane key={clips.map((c) => c.name).join()} root={root} slug={m.slug} clips={clips} busy={!!run} built={String(m.built)} /> : (
            <>
              {url && materials.length > 0 && <Suspense fallback={null}><ModelStage url={url} frameKey={m.slug} materials={materials} options={o} onError={setGlError} /></Suspense>}
              {(glError || !url) && <div className="pointer-events-none absolute inset-0 grid place-items-center p-8 text-center text-[12.5px] text-muted">{glError || (error ? "El modelo tiene un error: míralo en el informe." : run ? "" : "Construye el modelo para verlo.")}</div>}
              {url && (
                <div className="absolute inset-x-0 bottom-3 mx-auto flex w-fit items-center gap-1 rounded-xl bg-bg-2/90 p-1 shadow-pop">
                  {clips.length > 0 && <>
                    {tool(false, o.playing ? "Pausar" : "Reproducir", o.playing ? <Pause size={13} /> : <Play size={13} />, () => set({ playing: !o.playing }))}
                    <Select ariaLabel="Animación" value={o.clip} onChange={(clip) => set({ clip, playing: true })} options={[...clips.map((c) => ({ value: c.name, label: c.name, hint: `${c.seconds.toFixed(1)} s` })), { value: "", label: "Pose base" }]} />
                    <Select ariaLabel="Velocidad" value={String(o.speed)} onChange={(v) => set({ speed: Number(v) })} options={["0.25", "0.5", "1", "2"].map((v) => ({ value: v, label: `${v}×` }))} />
                    <span className="mx-0.5 h-4 w-px bg-line" />
                    {tool(o.bones, "Esqueleto", <Bone size={13} />, () => set({ bones: !o.bones }))}
                  </>}
                  {tool(o.wire, "Malla", <Triangle size={13} />, () => set({ wire: !o.wire }))}
                  {tool(o.grid, "Suelo", <Grid3x3 size={13} />, () => set({ grid: !o.grid }))}
                  {tool(o.spin, "Girar", <Rotate3d size={13} />, () => set({ spin: !o.spin }))}
                </div>
              )}
            </>
          )}
        </div>
      </section>
      <Side root={root} m={m} report={report} error={error} />
    </>
  );
}

const NONE: ModelEntry[] = [];

/** 3D tab: models made by the AI with code (Blender runs hidden), seen, adjusted and placed in the game. */
export function ModelsView({ root }: { root: string }) {
  const items = useModels((s) => s.items[root]) ?? NONE;
  const picked = useModels((s) => s.selected[root]);
  const [creating, setCreating] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const m = items.find((x) => x.slug === picked) ?? items[0];
  useEffect(() => {
    void ensureBlender().catch(() => undefined);
    // The AI edits and builds from its own process: look for new results while the tab is open.
    const look = () => void loadModels(root).then(() => setLoaded(true), oops("No se pudieron leer los modelos"));
    look();
    const t = window.setInterval(() => { if (!document.hidden) void loadModels(root).catch(() => undefined); }, 1500);
    return () => window.clearInterval(t);
  }, [root]);
  return (
    <div data-resize-hold className="absolute inset-0 flex min-h-0 flex-col">
      <BlenderState />
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-52 shrink-0 flex-col border-r border-line bg-bg-2">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3">
            <span className="text-[12.5px] font-semibold text-fg">Modelos</span>
            <button onClick={() => setCreating(true)} className="flex h-6 items-center gap-1 rounded-md bg-surface-2 px-2 text-[11.5px] text-fg hover:bg-line"><Plus size={12} /> Nuevo</button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto py-1">{items.map((x) => <Card key={x.slug} root={root} m={x} active={x.slug === m?.slug} />)}</div>
        </aside>
        {m ? <Detail key={m.slug} root={root} m={m} /> : loaded && (
          <div className="grid flex-1 place-items-center p-8 text-center">
            <div className="max-w-sm">
              <Box size={26} className="mx-auto text-accent" />
              <h2 className="mt-3 text-[15px] font-semibold text-fg">Crea tu primer modelo</h2>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">Describe un personaje, un objeto o un entorno. La IA que elijas lo modela con código y aquí lo ves, lo ajustas y lo pones en el juego.</p>
              <button onClick={() => setCreating(true)} className="btn-primary mt-4 h-8 rounded-md px-4 text-[12.5px]">Nuevo modelo</button>
            </div>
          </div>
        )}
      </div>
      <AnimatePresence>{creating && <NewModelDialog root={root} onClose={() => setCreating(false)} />}</AnimatePresence>
    </div>
  );
}
