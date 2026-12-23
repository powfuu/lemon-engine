import { motion } from "framer-motion";
import { spring } from "../../lib/motion";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Copy, Pencil, Plus, ShieldCheck, Trash2, Upload, X } from "lucide-react";
import { DEFAULT_CONFIG, PRESETS, REFERENCE_CATEGORIES, STYLE_LIMIT, activeCustom, newRuleId, referenceFilePath, styleFilePath, type AgentConfig, type Preset } from "../../features/agentConfig/config";
import { loadAgentConfig, saveAgentConfig } from "../../features/agentConfig/store";
import { useRuleLibrary } from "../../features/agentConfig/library";
import { useLibrary, projectName } from "../../features/library/libraryStore";
import { imageUrl, useAssets, type Asset } from "../../features/studio/assets";
import { mediaKind } from "../../features/studio/media";
import { FullscreenMedia } from "../ui/FullscreenMedia";
import { dropZone, local, projectFile, type Transfer } from "../../features/studio/transfers";
import { fs } from "../../services/workspace";
import { useUi } from "../../stores/uiStore";
import { toast } from "../../stores/toastStore";
import { confirmDialog } from "../ui/ConfirmDialog";
import { cn } from "../../lib/cn";
import { Modal } from "../ui/Modal";

const input = "w-full rounded-lg bg-bg/60 px-3 py-2 text-[12.5px] text-fg outline-none placeholder:text-faint focus:bg-bg";

/** Create / edit one rule set of the personal library. */
function RuleEditor({ initial, onSave, onCancel }: { initial: Preset; onSave: (p: Preset) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [rules, setRules] = useState(initial.rules.join("\n"));
  const list = rules.split("\n").map((r) => r.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean);
  return (
    <div className="flex flex-col gap-2.5 rounded-xl bg-surface p-4">
      <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Nombre (ej.: Diseño de Eva)" className={cn(input, "font-semibold")} />
      <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Descripción corta (para qué sirve)" className={input} />
      <textarea
        value={rules}
        onChange={(e) => setRules(e.target.value)}
        rows={8}
        placeholder={"Una regla por línea. Ej.:\nEva lleva siempre la espada a la espalda.\nEva tiene el pelo negro corto y ojos azules.\nNunca cambies su armadura plateada."}
        className={cn(input, "resize-y leading-relaxed")}
      />
      <div className="flex items-center justify-between">
        <span className="text-[11.5px] text-muted">{list.length} {list.length === 1 ? "regla" : "reglas"}</span>
        <div className="flex gap-2">
          <button onClick={onCancel} className="h-8 rounded-lg bg-surface-2/60 px-3 text-[12px] text-fg-2 hover:bg-surface-2">Cancelar</button>
          <button
            disabled={!title.trim() || !list.length}
            onClick={() => onSave({ id: initial.id, title: title.trim(), description: description.trim(), rules: list })}
            className="btn-primary h-8 rounded-lg px-4 text-[12px] disabled:opacity-50"
          >
            Guardar regla
          </button>
        </div>
      </div>
    </div>
  );
}

function RuleCard({ p, on, onToggle, actions }: { p: Preset; on: boolean; onToggle: () => void; actions: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("group rounded-xl p-3 transition-colors", on ? "bg-accent/10" : "bg-surface hover:bg-surface-2")}>
      <div className="flex items-start gap-2.5">
        <button onClick={onToggle} role="switch" aria-checked={on} aria-label={`Activar ${p.title}`} className={cn("mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded", on ? "bg-accent text-black" : "bg-surface-2")}>
          {on && <Check size={11} strokeWidth={3} />}
        </button>
        <button onClick={onToggle} className="min-w-0 flex-1 text-left">
          <span className="block text-[12.5px] font-semibold text-fg">{p.title}</span>
          {p.description && <span className="block text-[11.5px] leading-relaxed text-muted">{p.description}</span>}
        </button>
        <div className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">{actions}</div>
      </div>
      <button onClick={() => setOpen(!open)} className="ml-6 mt-1.5 flex items-center gap-1 text-[11px] text-faint hover:text-fg-2">
        <ChevronRight size={11} className={cn("transition-transform", open && "rotate-90")} /> {p.rules.length} reglas
      </button>
      {open && (
        <ul className="ml-6 mt-1.5 flex list-disc flex-col gap-1 pl-3 text-[11.5px] leading-relaxed text-fg-2 marker:text-faint">
          {p.rules.map((r, i) => <li key={i}>{r}</li>)}
        </ul>
      )}
    </div>
  );
}

const iconBtn = "grid h-6 w-6 place-items-center rounded-md text-faint hover:bg-surface-2 hover:text-fg";
const NO_ASSETS: Asset[] = [];
const MEDIA = /\.(png|jpe?g|gif|webp|bmp|svg|heic|heif|mp3|wav|ogg|m4a|flac|mp4|webm|mov|m4v)$/i;
const STYLE_EXT = /\.(png|jpe?g|webp|gif)$/i;

function AssetThumb({ root, path }: { root: string; path: string }) {
  const [src, setSrc] = useState("");
  const kind = mediaKind(path);
  useEffect(() => {
    if (kind === "file") return;
    let live = true;
    void imageUrl(root, path).then((url) => { if (live) setSrc(url); }).catch(() => undefined);
    return () => { live = false; };
  }, [root, path, kind]);
  if (kind !== "image") return <span className="grid size-14 place-items-center bg-surface-2 text-[10px] font-semibold uppercase text-muted">{kind === "audio" ? "audio" : kind === "video" ? "vídeo" : "file"}</span>;
  return src ? <img src={src} alt="" className="size-full object-cover" /> : <span className="block size-full bg-surface-2" />;
}

function ProjectPicker({ root, title, items, loading, query, onQuery, chosen, onToggle, busy, onBack, onAdd }: {
  root: string; title: string; items: Asset[]; loading: boolean; query: string; onQuery: (q: string) => void; chosen: string[]; onToggle: (path: string) => void; busy: boolean; onBack: () => void; onAdd: () => void;
}) {
  const q = query.trim().toLowerCase();
  const list = q ? items.filter((a) => a.path.toLowerCase().includes(q)) : items;
  const [view, setView] = useState<{ src: string; name: string; kind: "image" | "video" | "audio" } | null>(null);
  const open = async (a: Asset) => {
    const kind = mediaKind(a.path);
    if (kind === "file") return;
    const src = await imageUrl(root, a.path).catch(() => "");
    if (src) setView({ src, name: a.path.split("/").pop() ?? a.path, kind });
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} className="h-8 rounded-lg bg-surface-2 px-3 text-[12px] text-fg-2 hover:text-fg">Volver</button>
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">Assets · {title}</span>
        <button type="button" disabled={!chosen.length || busy} onClick={onAdd} className="btn-primary h-8 rounded-lg px-3 text-[12px] disabled:opacity-40">{busy ? "Copiando…" : `Añadir${chosen.length ? ` ${chosen.length}` : ""}`}</button>
      </div>
      <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Buscar en el proyecto" className={input} />
      {loading && !list.length ? <p className="text-[12.5px] text-muted">Cargando assets…</p> : !list.length ? <p className="text-[12.5px] text-muted">No hay imágenes ni sonidos que coincidan.</p> : (
        <div className="grid grid-cols-2 gap-1.5">
          {list.map((a) => {
            const on = chosen.includes(a.path);
            const name = a.path.split("/").pop() ?? a.path;
            return (
              <div key={a.path} className={cn("flex items-center gap-2 rounded-lg py-1.5 pl-1.5 pr-2.5", on ? "bg-accent/15 text-fg" : "bg-surface text-fg-2")}>
                <button type="button" title="Ver a tamaño completo" onClick={() => void open(a)} className="size-14 shrink-0 overflow-hidden rounded-md bg-black">
                  <AssetThumb root={root} path={a.path} />
                </button>
                <button type="button" aria-pressed={on} onClick={() => onToggle(a.path)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  <span className={cn("grid size-4 shrink-0 place-items-center rounded", on ? "bg-accent text-[#101400]" : "bg-surface-2 shadow-[inset_0_0_0_1px_var(--color-line)]")}>{on && <Check size={11} strokeWidth={3} />}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-medium">{name}</span>
                    <span className="block truncate text-[10.5px] text-muted">{a.path}</span>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
      {view && <FullscreenMedia src={view.src} name={view.name} kind={view.kind} onClose={() => setView(null)} />}
    </div>
  );
}

/** Per-project assistant rules: written presets, category references, and the global art style. */
export function AgentConfigDialog() {
  const open = useUi((s) => s.agentConfigOpen);
  const root = useLibrary((s) => s.current);
  const library = useRuleLibrary();
  const [cfg, setCfg] = useState<AgentConfig>(DEFAULT_CONFIG);
  const [editing, setEditing] = useState<Preset | null>(null);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<"written" | "refs" | "style">("written");
  const [stylePick, setStylePick] = useState(false);
  const [styleView, setStyleView] = useState<{ src: string; name: string } | null>(null);
  const [copying, setCopying] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const pickId = useRef("");
  const [fromProject, setFromProject] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [assetQuery, setAssetQuery] = useState("");
  const assetItems = useAssets((s) => (root && s.root === root ? s.items : NO_ASSETS));
  const assetsLoading = useAssets((s) => s.loading && s.root === root);
  useEffect(() => {
    if (!open || !root) return;
    setTab("written");
    setFromProject("");
    setStylePick(false);
    setStyleView(null);
    const assets = useAssets.getState();
    if (assets.root !== root) void assets.load(root);
    void loadAgentConfig(root).then((c) => {
      setCfg(c);
      // Rule sets shared through the project join the personal library.
      useRuleLibrary.getState().merge(c.custom ?? []);
    });
  }, [open, root]);
  if (!open || !root) return null;
  const roots = { game: root, studio: null };
  const close = () => { setEditing(null); useUi.setState({ agentConfigOpen: false }); };
  const attach = async (id: string, items: Transfer[]) => {
    const added: string[] = [];
    for (const item of items) {
      const src = await item.read();
      const match = /^data:[^,]*,/i.exec(src);
      if (!match) throw new Error(`No se pudo leer ${item.name}`);
      const dest = referenceFilePath(id, item.name);
      await fs.writeBase64(roots, dest, src.slice(match[0].length), "");
      added.push(dest.split("/").pop()!);
    }
    setCfg((c) => ({
      ...c,
      references: c.references.map((r) => (r.id === id ? { ...r, enabled: true, files: [...new Set([...r.files, ...added])] } : r)),
    }));
  };
  const addFromProject = async () => {
    if (!fromProject || !chosen.length) return;
    const list = assetItems.filter((a) => chosen.includes(a.path));
    setCopying(fromProject);
    try {
      await attach(fromProject, list.map((a) => projectFile(root, a)));
      setFromProject("");
      setChosen([]);
    } catch (err) {
      toast({ kind: "error", title: "No se pudo adjuntar", detail: String(err) });
    } finally {
      setCopying("");
    }
  };
  const removeRef = async (id: string, name: string) => {
    await fs.remove(roots, referenceFilePath(id, name)).catch(() => undefined);
    setCfg((c) => ({ ...c, references: c.references.map((r) => (r.id === id ? { ...r, files: r.files.filter((f) => f !== name) } : r)) }));
  };
  const addStyle = async (items: Transfer[]) => {
    const images = items.filter((item) => item.image && STYLE_EXT.test(item.name));
    if (!images.length) {
      toast({ kind: "error", title: "Solo imágenes", detail: "png, jpg, webp o gif" });
      return;
    }
    const room = STYLE_LIMIT - cfg.style.length;
    if (room <= 0) {
      toast({ kind: "error", title: "Máximo 10 imágenes de estilo" });
      return;
    }
    const take = images.slice(0, room);
    if (take.length < images.length) toast({ kind: "error", title: "Máximo 10 imágenes de estilo" });
    const added: string[] = [];
    for (const item of take) {
      const src = await item.read();
      const match = /^data:[^,]*,/i.exec(src);
      if (!match) throw new Error(`No se pudo leer ${item.name}`);
      const dest = styleFilePath(item.name);
      await fs.writeBase64(roots, dest, src.slice(match[0].length), "");
      added.push(dest.split("/").pop()!);
    }
    setCfg((c) => ({ ...c, style: [...new Set([...c.style, ...added])].slice(0, STYLE_LIMIT) }));
  };
  const removeStyle = async (name: string) => {
    await fs.remove(roots, styleFilePath(name)).catch(() => undefined);
    setCfg((c) => ({ ...c, style: c.style.filter((f) => f !== name) }));
  };
  const openStyle = async (name: string) => {
    const src = await imageUrl(root, styleFilePath(name)).catch(() => "");
    if (src) setStyleView({ src, name });
  };
  const toggle = (id: string) => setCfg((c) => ({ ...c, presets: c.presets.includes(id) ? c.presets.filter((p) => p !== id) : [...c.presets, id] }));
  const saveRule = (p: Preset) => {
    library.save(p);
    if (!cfg.presets.includes(p.id)) setCfg((c) => ({ ...c, presets: [...c.presets, p.id] })); // new rules start active here
    setEditing(null);
  };
  const removeRule = async (p: Preset) => {
    const ok = await confirmDialog({ title: "Borrar regla", message: `Se borrará «${p.title}» de tu biblioteca. Los proyectos que la tengan activa la conservan en su configuración hasta que la desactives.`, okLabel: "Borrar" });
    if (!ok) return;
    library.remove(p.id);
    setCfg((c) => ({ ...c, presets: c.presets.filter((x) => x !== p.id) }));
  };
  const save = async () => {
    setSaving(true);
    try {
      await saveAgentConfig(root, { ...cfg, custom: activeCustom(useRuleLibrary.getState().rules, cfg.presets) });
      toast({ kind: "success", title: "Reglas del agente guardadas", detail: `${projectName(root)} · .lemon/agent.json` });
      close();
    } catch (e) {
      toast({ kind: "error", title: "No se pudieron guardar", detail: String(e) });
    } finally {
      setSaving(false);
    }
  };
  const activeCount = cfg.presets.filter((id) => PRESETS.some((p) => p.id === id) || library.rules.some((r) => r.id === id)).length;
  const refCount = cfg.references.filter((r) => r.enabled && r.files.length > 0).length;

  return (
    <Modal title={`Agente del proyecto · ${projectName(root)}`} width={900} onClose={close}>
      <div className="flex max-h-[76vh] flex-col">
        <div role="tablist" className="flex shrink-0 gap-1 overflow-x-auto border-b border-line-soft px-6">
          {([["written", "Escritas"], ["refs", "Referencias"], ["style", "ART Global Style Configurator"]] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cn("relative h-10 shrink-0 px-3 text-[12.5px] font-medium whitespace-nowrap transition-colors", tab === id ? "text-fg" : "text-muted hover:text-fg-2")}>
              {label}
              {tab === id && <motion.span layoutId="agent-config-tab" transition={spring.snappy} className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-accent" />}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {tab === "style" ? (
            <>
              <p className="mb-4 text-[12.5px] leading-relaxed text-muted">
                Elige de 1 a 10 imágenes. Son el estilo de arte de este juego. El asistente las ve <b className="text-fg-2">antes de escribir</b> cualquier prompt de arte, así no hace falta repetir «estilo anime» ni otro estilo genérico.
              </p>
              {stylePick ? (
                <ProjectPicker
                  root={root}
                  title="Estilo de arte"
                  items={assetItems.filter((a) => STYLE_EXT.test(a.path))}
                  loading={assetsLoading}
                  query={assetQuery}
                  onQuery={setAssetQuery}
                  chosen={chosen}
                  onToggle={(p) => setChosen((cur) => cur.includes(p) ? cur.filter((x) => x !== p) : cur.length >= STYLE_LIMIT - cfg.style.length ? cur : [...cur, p])}
                  busy={copying === "style"}
                  onBack={() => { setStylePick(false); setChosen([]); }}
                  onAdd={() => {
                    const list = assetItems.filter((a) => chosen.includes(a.path));
                    setCopying("style");
                    void addStyle(list.map((a) => projectFile(root, a)))
                      .then(() => { setStylePick(false); setChosen([]); })
                      .catch((err) => toast({ kind: "error", title: "No se pudo añadir", detail: String(err) }))
                      .finally(() => setCopying(""));
                  }}
                />
              ) : (
                <>
                  <div
                    {...dropZone(async (items) => {
                      setCopying("style");
                      try { await addStyle(items); } catch (err) { toast({ kind: "error", title: "No se pudo añadir", detail: String(err) }); } finally { setCopying(""); }
                    })}
                    className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-line px-3 py-3 text-[12.5px] text-muted"
                  >
                    <span>{copying === "style" ? "Copiando…" : `${cfg.style.length}/${STYLE_LIMIT} · suelta imágenes aquí`}</span>
                    <span className="flex shrink-0 gap-1">
                      <button type="button" onClick={() => { setStylePick(true); setChosen([]); setAssetQuery(""); }} className="h-7 rounded-md bg-surface-2 px-2 text-fg-2 hover:text-fg">Proyecto</button>
                      <button type="button" onClick={() => { pickId.current = "style"; fileRef.current?.click(); }} className="flex h-7 items-center gap-1 rounded-md bg-surface-2 px-2 text-fg-2 hover:text-fg">
                        <Upload size={12} /> Fuera
                      </button>
                    </span>
                  </div>
                  {cfg.style.length > 0 && (
                    <div className="mt-3 grid grid-cols-5 gap-2">
                      {cfg.style.map((name) => (
                        <div key={name} className="relative aspect-square overflow-hidden rounded-lg bg-black">
                          <button type="button" title="Ver a tamaño completo" onClick={() => void openStyle(name)} className="size-full">
                            <AssetThumb root={root} path={styleFilePath(name)} />
                          </button>
                          <button type="button" title="Quitar" onClick={() => void removeStyle(name)} className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-black/70 text-white">
                            <X size={11} />
                          </button>
                          <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-black/60 px-1.5 py-1 text-[10px] text-white">{name}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
              {styleView && <FullscreenMedia src={styleView.src} name={styleView.name} kind="image" onClose={() => setStyleView(null)} />}
            </>
          ) : tab === "refs" ? (
            <>
              <p className="mb-4 text-[12.5px] leading-relaxed text-muted">
                Puedes añadir varios a la vez, del proyecto o de fuera. Solo las categorías <b className="text-fg-2">encendidas y con archivos</b> entran en cada mensaje. Al soltar o elegir, la categoría se enciende.
              </p>
              {fromProject ? (
                <ProjectPicker
                  root={root}
                  title={REFERENCE_CATEGORIES.find((c) => c.id === fromProject)?.title ?? "Referencias"}
                  items={assetItems.filter((a) => MEDIA.test(a.path))}
                  loading={assetsLoading}
                  query={assetQuery}
                  onQuery={setAssetQuery}
                  chosen={chosen}
                  onToggle={(p) => setChosen((cur) => cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p])}
                  busy={copying === fromProject}
                  onBack={() => { setFromProject(""); setChosen([]); }}
                  onAdd={() => void addFromProject()}
                />
              ) : (
              <div className="grid grid-cols-2 gap-2">
                {REFERENCE_CATEGORIES.map((cat) => {
                  const ref = cfg.references.find((r) => r.id === cat.id) ?? { id: cat.id, enabled: false, files: [] as string[] };
                  return (
                    <div key={cat.id} className={cn("rounded-xl p-3", ref.enabled ? "bg-accent/10" : "bg-surface")}>
                      <div className="flex items-start gap-2.5">
                        <button type="button" role="switch" aria-checked={ref.enabled} aria-label={`Usar referencias de ${cat.title}`} onClick={() => setCfg((c) => ({ ...c, references: c.references.map((r) => (r.id === cat.id ? { ...r, enabled: !r.enabled } : r)) }))} className={cn("relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full transition-colors", ref.enabled ? "bg-accent shadow-[0_0_12px_-2px_var(--color-accent)]" : "bg-surface-2 shadow-[inset_0_0_0_1px_var(--color-line)]")}>
                          <span className={cn("absolute top-[2px] size-[14px] rounded-full shadow-sm transition-all", ref.enabled ? "left-4 bg-[#101400]" : "left-[2px] bg-[#8d8d8d]")} />
                        </button>
                        <div className="min-w-0 flex-1">
                          <span className="block text-[12.5px] font-semibold text-fg">{cat.title}</span>
                          <span className="block text-[11.5px] leading-relaxed text-muted">{cat.hint}</span>
                        </div>
                      </div>
                      <div
                        {...dropZone(async (items) => {
                          setCopying(cat.id);
                          try { await attach(cat.id, items); } finally { setCopying(""); }
                        })}
                        className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-dashed border-line px-2.5 py-2 text-[11.5px] text-muted"
                      >
                        <span className="truncate">{copying === cat.id ? "Copiando…" : "Suelta varios aquí"}</span>
                        <span className="flex shrink-0 gap-1">
                          <button type="button" onClick={() => { setFromProject(cat.id); setChosen([]); setAssetQuery(""); }} className="h-7 rounded-md bg-surface-2 px-2 text-fg-2 hover:text-fg">Proyecto</button>
                          <button type="button" onClick={() => { pickId.current = cat.id; fileRef.current?.click(); }} className="flex h-7 items-center gap-1 rounded-md bg-surface-2 px-2 text-fg-2 hover:text-fg">
                            <Upload size={12} /> Fuera
                          </button>
                        </span>
                      </div>
                      {ref.files.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {ref.files.map((name) => (
                            <span key={name} className="flex max-w-full items-center gap-1 rounded-md bg-bg/60 px-2 py-1 font-mono text-[11px] text-fg-2">
                              <span className="truncate">{name}</span>
                              <button type="button" title="Quitar" onClick={() => void removeRef(cat.id, name)} className="text-faint hover:text-error"><X size={11} /></button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              )}
            </>
          ) : (
          <>
          <p className="mb-4 text-[12.5px] leading-relaxed text-muted">
            Las reglas <b className="text-fg-2">marcadas</b> están activas en este proyecto y el asistente las recibe antes de <b className="text-fg-2">cada mensaje</b>, con la API y con Codex. Vienen escritas en el programa. Tus reglas propias quedan en tu biblioteca para usarlas en cualquier proyecto.
          </p>

          <div className="mb-2 flex items-center justify-between">
            <span className="term-heading">Mis reglas</span>
            <button onClick={() => setEditing({ id: "", title: "", description: "", rules: [] })} className="flex h-7 items-center gap-1.5 rounded-lg bg-surface-2/60 px-2.5 text-[12px] text-fg-2 hover:bg-surface-2 hover:text-fg">
              <Plus size={13} /> Nueva regla
            </button>
          </div>
          {editing && <div className="mb-3"><RuleEditor initial={editing} onCancel={() => setEditing(null)} onSave={(p) => saveRule({ ...p, id: p.id || newRuleId(p.title) })} /></div>}
          {library.rules.length === 0 && !editing ? (
            <div className="mb-2 rounded-xl bg-surface/50 px-4 py-5 text-center text-[12px] text-muted">
              Aún no tienes reglas propias. Crea una (por ejemplo «Diseño de Eva» o «Estilo de menús») o duplica un preset incluido para adaptarlo.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {library.rules.map((p) => (
                <RuleCard
                  key={p.id}
                  p={p}
                  on={cfg.presets.includes(p.id)}
                  onToggle={() => toggle(p.id)}
                  actions={<>
                    <button title="Editar" onClick={() => setEditing(p)} className={iconBtn}><Pencil size={12} /></button>
                    <button title="Borrar de mi biblioteca" onClick={() => void removeRule(p)} className={cn(iconBtn, "hover:text-error")}><Trash2 size={12} /></button>
                  </>}
                />
              ))}
            </div>
          )}

          <div className="term-heading mb-2 mt-6">Incluidas</div>
          <div className="grid grid-cols-2 gap-2">
            {PRESETS.map((p) => (
              <RuleCard
                key={p.id}
                p={p}
                on={cfg.presets.includes(p.id)}
                onToggle={() => toggle(p.id)}
                actions={<button title="Duplicar en mis reglas para editarla" onClick={() => setEditing({ ...p, id: "", title: `${p.title} (mi versión)` })} className={iconBtn}><Copy size={12} /></button>}
              />
            ))}
          </div>

          <div className="term-heading mb-2 mt-6">Notas del equipo para este proyecto</div>
          <textarea
            value={cfg.notes}
            onChange={(e) => setCfg((c) => ({ ...c, notes: e.target.value }))}
            rows={5}
            placeholder={"Contexto que el asistente debe conocer siempre en este proyecto (historia, personajes, nombres…)."}
            className={cn(input, "resize-y leading-relaxed")}
          />
          </>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const id = pickId.current;
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (!id || !files.length) return;
            setCopying(id);
            const job = id === "style" ? addStyle(files.map(local)) : attach(id, files.map(local));
            void job.catch((err) => toast({ kind: "error", title: "No se pudo adjuntar", detail: String(err) })).finally(() => setCopying(""));
          }}
        />
        <div className="flex items-center justify-between border-t border-line-soft px-6 py-3">
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted"><ShieldCheck size={13} className="text-success" /> {activeCount} reglas activas · {refCount} referencias · {cfg.style.length}/{STYLE_LIMIT} estilo</span>
          <div className="flex gap-2">
            <button onClick={() => setCfg({ ...DEFAULT_CONFIG, notes: cfg.notes, references: cfg.references, style: cfg.style })} className="h-8 rounded-lg bg-surface-2/60 px-3 text-[12px] text-fg-2 hover:bg-surface-2">Restablecer</button>
            <button onClick={() => void save()} disabled={saving} className="btn-primary h-8 rounded-lg px-4 text-[12px] disabled:opacity-60">Guardar</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
