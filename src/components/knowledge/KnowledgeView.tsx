import { useEffect, useMemo, useRef, useState } from "react";
import { Brain, Check, Eye, FileVideo, Gamepad2, Image as ImageIcon, Link2, Loader2, NotebookPen, Plus, RotateCcw, Sparkles, Star, Trash2, Wand2, X } from "lucide-react";
import { ASPECTS, isVideoUrl, itemDir, knowledgeBlock, studyOrder, type KnowledgeEntry, type KnowledgeKind } from "../../features/knowledge/knowledge";
import { useKnowledge } from "../../features/knowledge/study";
import { useChats } from "../../features/chat/chatStore";
import { fs } from "../../services/workspace";
import { ChatView, RichText } from "../chat/ChatView";
import { confirmDialog } from "../ui/ConfirmDialog";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";

const input = "w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-[12.5px] text-fg outline-none placeholder:text-faint focus:border-accent/60";
const label = "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted";

const KINDS: { id: KnowledgeKind; title: string; icon: React.ReactNode }[] = [
  { id: "video", title: "Vídeo (anime, gameplay…)", icon: <FileVideo size={13} /> },
  { id: "image", title: "Imágenes", icon: <ImageIcon size={13} /> },
  { id: "game", title: "Juego de referencia", icon: <Gamepad2 size={13} /> },
  { id: "link", title: "Enlace", icon: <Link2 size={13} /> },
  { id: "text", title: "Notas / documento", icon: <NotebookPen size={13} /> },
];
const kindIcon = (k: KnowledgeKind) => KINDS.find((x) => x.id === k)?.icon;

/** A project image as a blob URL (thumbnails of the reference material). */
function useProjectImage(root: string, path: string | undefined) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!path) return;
    let live = true;
    let made: string | undefined;
    void fs.readBase64({ game: root, studio: null }, path).then((b64) => {
      if (!live) return;
      const ext = path.split(".").pop()?.toLowerCase();
      made = `data:image/${ext === "jpg" ? "jpeg" : ext};base64,${b64}`;
      setUrl(made);
    }, () => undefined);
    return () => { live = false; };
  }, [root, path]);
  return url;
}

function Thumb({ root, path, className }: { root: string; path?: string; className?: string }) {
  const url = useProjectImage(root, path);
  return url ? <img src={url} alt="" className={cn("object-cover", className)} /> : <div className={cn("bg-surface-2", className)} />;
}

export function KnowledgeView({ root }: { root: string }) {
  const items = useKnowledge((s) => s.items[root]);
  const progress = useKnowledge((s) => s.progress);
  const [sel, setSel] = useState<string | "new" | "ai">();
  useEffect(() => { void useKnowledge.getState().load(root); }, [root]);
  const list = items ?? [];
  const current = list.find((i) => i.id === sel);
  const on = list.filter((i) => i.enabled);
  const learned = on.filter((i) => i.learned.trim()).length;
  return (
    <div data-resize-hold className="absolute inset-0 flex min-h-0">
      <aside className="flex w-72 shrink-0 flex-col border-r border-line bg-bg-2">
        <div className="flex h-10 items-center gap-2 border-b border-line px-3">
          <Brain size={14} className="text-accent" />
          <span className="text-[12.5px] font-semibold text-fg">Intelligent Plus</span>
          <div className="flex-1" />
          <button onClick={() => setSel("new")} className="flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-[11.5px] font-semibold text-black hover:opacity-90"><Plus size={12} /> Referencia</button>
        </div>
        <button onClick={() => setSel("ai")} className={cn("flex items-center gap-2 border-b border-line-soft px-3 py-2 text-left text-[11.5px]", sel === "ai" ? "bg-accent/12 text-fg" : "text-muted hover:bg-surface-2")}>
          <Eye size={12} /> Lo que la IA aplica: {on.length} activas · {learned} aprendidas
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {items === undefined && <div className="px-3 py-4 text-[12px] text-faint">Cargando…</div>}
          {items && list.length === 0 && <div className="px-3 py-6 text-center text-[12px] leading-relaxed text-faint">Añade vídeos de anime, otros juegos, imágenes o enlaces. La IA los estudia y aplica lo aprendido en el chat y en Motor Drive AI.</div>}
          {list.map((i) => {
            const st = progress[i.id];
            const thumb = i.files.find((f) => f.startsWith("sheet")) ?? i.files.find((f) => /\.(png|jpe?g|webp|gif)$/i.test(f));
            return (
              <button key={i.id} onClick={() => setSel(i.id)} className={cn("flex w-full items-center gap-2.5 px-3 py-2 text-left", sel === i.id ? "bg-accent/12" : "hover:bg-surface-2", !i.enabled && "opacity-50")}>
                <div className="relative size-10 shrink-0 overflow-hidden rounded-md">
                  {thumb ? <Thumb root={root} path={`${itemDir(i.id)}/${thumb}`} className="size-10" /> : <div className="grid size-10 place-items-center bg-surface-2 text-muted">{kindIcon(i.kind)}</div>}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] text-fg">{i.title}</div>
                  <div className="flex items-center gap-1 text-[11px] text-faint">
                    {st ? <><Loader2 size={10} className="shrink-0 animate-spin text-accent" /> <span className="truncate">{st}</span></> : i.learned.trim() ? <><Sparkles size={10} className="text-success" /> Aprendida</> : "Sin estudiar"}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </aside>
      <section className="relative min-w-0 flex-1">
        {sel === "new" ? <AddReference root={root} onDone={(id) => setSel(id)} />
          : sel === "ai" ? <WhatAiGets entries={list} />
          : current ? <ReferenceDetail key={current.id} root={root} e={current} onGone={() => setSel(undefined)} />
          : (
            <div className="grid h-full place-items-center p-8 text-center">
              <div className="max-w-md">
                <Brain size={26} className="mx-auto mb-3 text-accent" />
                <div className="text-[15px] font-semibold text-fg">Potencia lo que sabe la IA</div>
                <p className="mt-2 text-[12.5px] leading-relaxed text-muted">¿Haces un 2D anime? Pásale un clip de anime y copiará su estilo; pásale otros juegos 2D y servirán de referencia para animaciones, movimiento y entornos. Cada referencia se estudia una vez y lo aprendido se aplica siempre, en todas las conversaciones y oleadas. Puedes desactivarla o borrarla cuando quieras.</p>
                <button onClick={() => setSel("new")} className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-[12.5px] font-semibold text-black"><Plus size={13} /> Añadir referencia</button>
                <ul className="mx-auto mt-5 max-w-sm space-y-1.5 text-left text-[12px] text-muted">
                  <li>• <b className="text-fg-2">Vídeos de YouTube y otros</b>: se descargan y se analizan de verdad: un fotograma por escena y ráfagas de 16 fotogramas seguidos en los momentos de acción (timing, smears, impactos).</li>
                  <li>• <b className="text-fg-2">Páginas web</b> (ArtStation, wikis, artbooks): se guardan su texto y sus imágenes.</li>
                  <li>• La IA estudia todo por lotes, escribe una guía de producción con valores concretos y elige las imágenes de estilo que se envían como referencia al generar arte.</li>
                  <li>• <b className="text-fg-2">Prueba visual</b>: redibuja una captura de tu juego en el estilo aprendido para comprobar que sirve.</li>
                </ul>
              </div>
            </div>
          )}
      </section>
    </div>
  );
}

function Aspects({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {ASPECTS.map((a) => {
        const on = value.includes(a.id);
        return (
          <button key={a.id} onClick={() => onChange(on ? value.filter((x) => x !== a.id) : [...value, a.id])} className={cn("rounded-full border px-2.5 py-1 text-[11.5px]", on ? "border-accent/60 bg-accent/15 text-fg" : "border-line text-muted hover:text-fg")}>
            {on && <Check size={11} className="mr-1 inline" />}{a.label}
          </button>
        );
      })}
    </div>
  );
}

function AddReference({ root, onDone }: { root: string; onDone: (id?: string) => void }) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<KnowledgeKind>("video");
  const [aspects, setAspects] = useState<string[]>(["style", "animation"]);
  const [notes, setNotes] = useState("");
  const [url, setUrl] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const addFiles = (list: FileList | File[]) => {
    const arr = [...list];
    setFiles((f) => [...f, ...arr].slice(0, 20));
    if (arr.some((f) => f.type.startsWith("video/"))) setKind("video");
    else if (arr.length && arr.every((f) => f.type.startsWith("image/")) && kind === "video") setKind("image");
    if (!title && arr[0]) setTitle(arr[0].name.replace(/\.[^.]+$/, ""));
  };
  const ready = !saving && (files.length > 0 || !!url.trim() || (kind === "game" && !!title.trim()) || !!notes.trim());
  const save = async () => {
    setSaving(true);
    try {
      await useKnowledge.getState().add(root, { title, kind, aspects, notes, url, files });
      onDone(useKnowledge.getState().items[root]?.[0]?.id);
    } catch (e) {
      toast({ kind: "error", title: "No se pudo añadir la referencia", detail: String(e) });
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-4 px-5 py-5">
        <div className="flex items-center gap-2">
          <span className="text-[14.5px] font-semibold text-fg">Nueva referencia</span>
          <div className="flex-1" />
          <button onClick={() => onDone()} className="rounded-md px-2 py-1 text-[12px] text-fg-2 hover:bg-surface-2">Cancelar</button>
          <button disabled={!ready} onClick={() => void save()} className="flex items-center gap-1 rounded-md bg-accent px-3 py-1.5 text-[12px] font-semibold text-black disabled:opacity-40">
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} Añadir y estudiar
          </button>
        </div>
        <div>
          <label className={label}>Tipo</label>
          <div className="flex flex-wrap gap-1.5">
            {KINDS.map((k) => (
              <button key={k.id} onClick={() => setKind(k.id)} className={cn("flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px]", kind === k.id ? "border-accent/60 bg-accent/15 text-fg" : "border-line text-muted hover:text-fg")}>{k.icon} {k.title}</button>
            ))}
          </div>
        </div>
        <div>
          <label className={label}>Nombre</label>
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "game" ? "Hollow Knight" : "Pelea de Demon Slayer, ep. 19"} className={input} />
        </div>
        {kind !== "game" && kind !== "text" || files.length ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
            onClick={() => picker.current?.click()}
            className="cursor-pointer rounded-lg border border-dashed border-line px-4 py-5 text-center text-[12px] text-muted hover:border-accent/60 hover:text-fg"
          >
            <input ref={picker} type="file" multiple accept="video/*,image/*,.md,.txt" className="hidden" onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
            Arrastra vídeos o imágenes aquí, o haz clic para elegirlos
            <div className="mt-1 text-[11px] text-faint">De cada vídeo se guardan 12 fotogramas clave y una hoja de contacto (el vídeo no se copia al proyecto).</div>
          </div>
        ) : null}
        {files.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {files.map((f, i) => (
              <span key={i} className="flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1 text-[11.5px] text-fg-2">
                {f.type.startsWith("video/") ? <FileVideo size={11} /> : <ImageIcon size={11} />} {f.name}
                <button onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} className="text-muted hover:text-error"><X size={11} /></button>
              </span>
            ))}
          </div>
        )}
        <div>
          <label className={label}>Enlace (opcional)</label>
          <input value={url} onChange={(e) => { setUrl(e.target.value); const v = e.target.value.trim(); if (/^https?:\/\//i.test(v)) setKind(isVideoUrl(v) ? "video" : kind === "video" ? "link" : kind); }} placeholder="https://www.youtube.com/watch?v=…  ·  página del juego, artbook…" className={input} />
          {/^https?:\/\//i.test(url.trim()) && <div className="mt-1 text-[11.5px] text-faint">{isVideoUrl(url.trim()) ? "Vídeo: se descargará (solo imagen, hasta 1080p) y se analizará escena a escena, con ráfagas de animación." : "Página: se guardarán su texto y sus imágenes. Si es un vídeo de otra web, elige el tipo «Vídeo»."}</div>}
        </div>
        <div>
          <label className={label}>Qué tomar de ella</label>
          <Aspects value={aspects} onChange={setAspects} />
        </div>
        <div>
          <label className={label}>Notas para la IA</label>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder={"Qué copiar y qué no. Por ejemplo:\nCopia el trazo y los smears de los golpes, y el timing en 2s.\nNo copies la paleta: la nuestra es más fría."} className={input} />
        </div>
      </div>
    </div>
  );
}

function ReferenceDetail({ root, e, onGone }: { root: string; e: KnowledgeEntry; onGone: () => void }) {
  const st = useKnowledge((s) => s.progress[e.id]);
  const [tab, setTab] = useState<"learned" | "material" | "log">(e.learned ? "learned" : st ? "log" : "material");
  const [edit, setEdit] = useState<string | null>(null);
  const [notes, setNotes] = useState(e.notes);
  const log = useChats((s) => (e.studyThread ? s.threads[e.studyThread] : undefined));
  const k = useKnowledge.getState();
  useEffect(() => {
    if (notes === e.notes) return;
    const t = window.setTimeout(() => void k.update(root, e.id, { notes }), 500);
    return () => window.clearTimeout(t);
  }, [notes, e.notes, e.id, root, k]);
  const pics = studyOrder(e.files);
  const refs = new Set(e.refs ?? []);
  const s = e.stats ?? {};
  const got = [s.sourceTitle && `«${s.sourceTitle}»`, s.duration && `${Math.round(s.duration)} s de vídeo`, s.scenes && `${s.scenes} escenas`, s.bursts && `${s.bursts} ráfagas de animación`, s.pageImages && `${s.pageImages} imágenes web`, s.pageText && "texto de la página"].filter(Boolean).join(" · ");
  const remove = async () => {
    if (!(await confirmDialog({ title: "Borrar referencia", message: `Se borrará «${e.title}» y lo que la IA aprendió de ella. Dejará de aplicarse.`, okLabel: "Borrar", danger: true }))) return;
    await k.remove(root, e.id);
    onGone();
  };
  return (
    <div className="absolute inset-0 flex min-h-0 flex-col">
      <header className="border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-muted">{kindIcon(e.kind)}</span>
          <span className="min-w-0 flex-1 truncate text-[14.5px] font-semibold text-fg">{e.title}</span>
          <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-fg-2" title="Si está desactivada, la IA no la aplica">
            <input type="checkbox" checked={e.enabled} onChange={(x) => void k.update(root, e.id, { enabled: x.target.checked })} className="accent-[var(--color-accent)]" /> Activa
          </label>
          <button disabled={!!st} onClick={() => { k.study(root, e.id); setTab("log"); }} className="flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1 text-[11.5px] text-fg hover:bg-line disabled:opacity-50">
            {st ? <Loader2 size={11} className="animate-spin" /> : <RotateCcw size={11} />} {st ? "Trabajando" : e.learned ? "Estudiar de nuevo" : "Estudiar"}
          </button>
          <button disabled={!!st || !e.learned} title="Redibuja una captura de tu juego en el estilo aprendido (aparece en el registro)" onClick={() => { void k.styleTest(root, e.id); setTab("log"); }} className="flex items-center gap-1 rounded-md bg-accent/15 px-2 py-1 text-[11.5px] text-accent hover:bg-accent/25 disabled:opacity-40">
            <Wand2 size={11} /> Prueba visual
          </button>
          <button onClick={() => void remove()} title="Borrar" className="rounded-md p-1.5 text-muted hover:bg-error/15 hover:text-error"><Trash2 size={14} /></button>
        </div>
        {e.url && <a href={e.url} target="_blank" rel="noreferrer" className="mt-1 block truncate text-[11.5px] text-accent hover:underline">{e.url}</a>}
        {st && <div className="mt-2 flex items-center gap-2 rounded-md bg-accent/10 px-2.5 py-1.5 text-[12px] text-fg"><Loader2 size={12} className="animate-spin text-accent" /> {st}</div>}
        {got && <div className="mt-1 text-[11.5px] text-faint">Extraído: {got}</div>}
        <div className="mt-2"><Aspects value={e.aspects} onChange={(aspects) => void k.update(root, e.id, { aspects })} /></div>
        <textarea value={notes} onChange={(x) => setNotes(x.target.value)} rows={2} placeholder="Notas para la IA: qué copiar y qué no" className={cn(input, "mt-2 text-[12px]")} />
      </header>
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-3">
        {([["learned", "Lo aprendido"], ["material", `Material (${e.files.length})`], ["log", "Registro del estudio"]] as const).map(([t, l]) => (
          <button key={t} onClick={() => setTab(t)} className={cn("rounded-md px-2.5 py-1 text-[12px]", tab === t ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>{l}</button>
        ))}
        {e.learnedAt && <span className="ml-auto text-[11px] text-faint">Estudiada {new Date(e.learnedAt).toLocaleString()}</span>}
      </div>
      <div className="relative min-h-0 flex-1">
        {tab === "learned" ? (
          <div className="absolute inset-0 overflow-y-auto px-5 py-4">
            <div className="mx-auto max-w-3xl">
              {edit !== null ? (
                <>
                  <textarea value={edit} onChange={(x) => setEdit(x.target.value)} rows={22} className={cn(input, "font-mono text-[12px]")} />
                  <div className="mt-2 flex justify-end gap-2">
                    <button onClick={() => setEdit(null)} className="rounded-md px-2 py-1 text-[12px] text-fg-2 hover:bg-surface-2">Cancelar</button>
                    <button onClick={() => void k.setLearned(root, e.id, edit).then(() => setEdit(null))} className="rounded-md bg-accent px-3 py-1 text-[12px] font-semibold text-black">Guardar</button>
                  </div>
                </>
              ) : e.learned ? (
                <>
                  <div className="mb-2 flex justify-end"><button onClick={() => setEdit(e.learned)} className="text-[11.5px] text-muted hover:text-fg">Editar lo aprendido</button></div>
                  <div className="text-[13.5px] leading-[1.7] text-fg/90"><RichText text={e.learned} root={root} /></div>
                </>
              ) : (
                <div className="text-[12.5px] text-faint">{st ? `${st}…` : "Aún no se ha estudiado. Pulsa «Estudiar»."}</div>
              )}
            </div>
          </div>
        ) : tab === "material" ? (
          <div className="absolute inset-0 overflow-y-auto p-4">
            {pics.length ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
                {pics.map((f) => (
                  <div key={f} className={cn("relative", (f.startsWith("sheet") || f.startsWith("burst_")) && "col-span-2")}>
                    <Thumb root={root} path={`${itemDir(e.id)}/${f}`} className={cn("w-full rounded-md bg-black", f.startsWith("sheet") || f.startsWith("burst_") ? "aspect-video object-contain" : "aspect-video")} />
                    <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] text-white">{f.startsWith("burst_") ? "Ráfaga 24 fps" : f.startsWith("sheet") ? "Hoja de contacto" : f}</span>
                    {refs.has(f) && <span title="Referencia de estilo: se envía al generar arte" className="absolute right-1 top-1 flex items-center gap-0.5 rounded bg-accent px-1 text-[10px] font-semibold text-black"><Star size={9} /> Estilo</span>}
                  </div>
                ))}
              </div>
            ) : <div className="text-[12.5px] text-faint">{st ? "Extrayendo el material…" : "Sin imágenes: la IA investiga el enlace y las notas."}</div>}
          </div>
        ) : log ? <div className="absolute inset-0"><ChatView id={log.id} readOnly /></div> : <div className="p-6 text-[12.5px] text-faint">Sin estudio todavía.</div>}
      </div>
    </div>
  );
}

function WhatAiGets({ entries }: { entries: KnowledgeEntry[] }) {
  const text = useMemo(() => knowledgeBlock(entries), [entries]);
  return (
    <div className="absolute inset-0 overflow-y-auto px-5 py-4">
      <div className="mx-auto max-w-3xl">
        <div className="mb-3 text-[12.5px] leading-relaxed text-muted">Esto es lo que reciben todas las IA (chat, sesiones y Motor Drive AI) en cada turno, junto con las reglas del proyecto. Desactiva o borra una referencia para dejar de aplicarla.</div>
        {text ? <pre className="selectable whitespace-pre-wrap break-words rounded-lg bg-term p-4 font-mono text-[11.5px] leading-5 text-fg-2">{text}</pre> : <div className="text-[12.5px] text-faint">No hay referencias activas.</div>}
      </div>
    </div>
  );
}
