import { BookText, Columns2, Eye, Hash, ImagePlus, Languages, Loader2, MessageSquare, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { attachMedia, createNote, loadNotes, renameNote, selectNote, trashNote, useStories, type Note, CSV_PATH, loadDialogues, saveDialogues, storiesChat, localeName, localeOk, type Dialogues, fillDialogues } from "../../features/stories/stories";
import { fs } from "../../services/workspace";
import { useStudio } from "../../features/studio/studio";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { confirmDialog } from "../ui/ConfirmDialog";
import { ContextMenu } from "../ui/ContextMenu";
import { promptDialog } from "../ui/PromptDialog";
import { useSplit } from "../../hooks/useResize";
import { ChatView, RichText } from "../chat/ChatView";

const oops = (title: string) => (e: unknown) => toast({ kind: "error", title, detail: e instanceof Error ? e.message : String(e) });

/** Chapters of a note: its `#`/`##`/`###` headings, with the line where each starts. */
function chapters(text: string): { level: number; title: string; line: number }[] {
  return text.split("\n").map((l, line) => { const h = /^(#{1,3})\s+(.+)/.exec(l); return h ? { level: h[1]!.length, title: h[2]!.trim(), line } : null; }).filter((x): x is { level: number; title: string; line: number } => !!x);
}

function NoteRow({ root, note, active }: { root: string; note: Note; active: boolean }) {
  const rename = async () => {
    const title = await promptDialog({ title: "Renombrar nota", label: "Nuevo título", value: note.name, okLabel: "Renombrar" });
    if (title) await renameNote(root, note, title).catch(oops("No se pudo renombrar"));
  };
  const trash = async () => {
    if (await confirmDialog({ title: `Borrar «${note.name}»`, message: `${note.path} se borrará. Esto no se puede deshacer salvo por git.`, okLabel: "Borrar", danger: true })) await trashNote(root, note).catch(oops("No se pudo borrar"));
  };
  return (
    <ContextMenu items={[
      { label: "Renombrar", icon: Pencil, onSelect: () => void rename() },
      { label: "Borrar", icon: Trash2, danger: true, onSelect: () => void trash() },
    ]}>
      <button onClick={() => selectNote(root, note.path)} aria-current={active} className={cn("flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left", active ? "bg-accent/12" : "hover:bg-surface-2")}>
        <BookText size={14} className={cn("shrink-0", active ? "text-accent" : "text-muted")} />
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg">{note.name}</span>
      </button>
    </ContextMenu>
  );
}

const MODES = [["edit", "Editar", Pencil], ["split", "Dividido", Columns2], ["read", "Lectura", Eye]] as const;

function NoteEditor({ root, note }: { root: string; note: Note }) {
  const mode = useStories((s) => s.mode);
  const viewLocale = useStories((s) => s.viewLocale);
  const [file, setFile] = useState<{ text: string; version: string }>();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [dlg, setDlg] = useState<Dialogues>({ locales: [], rows: [] });
  const ref = useRef<HTMLTextAreaElement>(null);
  const dirty = !!file && text !== file.text;
  const chs = useMemo(() => chapters(text), [text]);
  // The reader shows translated text: `{KEY}` placeholders become the dialogue's value for this language.
  const locale = dlg.locales.includes(viewLocale) ? viewLocale : dlg.locales[0] ?? "";
  const shown = useMemo(() => (locale ? fillDialogues(text, dlg, locale) : text), [text, dlg, locale]);

  useEffect(() => {
    let on = true;
    void fs.read({ game: root, studio: null }, note.path).then((r) => { if (on) { setFile(r); setText(r.text); } }, oops("No se pudo abrir la nota"));
    return () => { on = false; };
  }, [root, note.path]);

  // Dialogues for placeholder substitution in the reader; refreshed so edits in the Diálogos tab show up.
  useEffect(() => {
    let on = true;
    const look = () => void loadDialogues(root).then((r) => { if (on) setDlg(r.data); }, () => undefined);
    look();
    const t = window.setInterval(() => { if (!document.hidden) look(); }, 2500);
    return () => { on = false; window.clearInterval(t); };
  }, [root]);

  // The latest text/file, so the flush-on-leave (below) never writes a stale snapshot.
  const latest = useRef({ text, file });
  latest.current = { text, file };
  const save = async () => {
    const { text: t, file: f } = latest.current;
    if (!f || t === f.text) return;
    try {
      const version = await fs.write({ game: root, studio: null }, note.path, t, f.version);
      setFile({ text: t, version });
      useStudio.getState().bump();
    } catch (e) { oops("No se pudo guardar")(e); }
  };
  // Save shortly after the user stops typing, and once more when leaving the note.
  useEffect(() => {
    if (!dirty) return;
    const t = window.setTimeout(() => void save(), 800);
    return () => window.clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { void save(); }, [note.path]); // eslint-disable-line react-hooks/exhaustive-deps

  const insert = (md: string) => {
    const el = ref.current;
    const at = el ? el.selectionStart : text.length;
    const next = `${text.slice(0, at)}${md}${text.slice(el ? el.selectionEnd : text.length)}`;
    setText(next);
    requestAnimationFrame(() => { if (el) { el.focus(); el.selectionStart = el.selectionEnd = at + md.length; } });
  };
  const attach = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try { for (const f of Array.from(files)) insert(`\n\n${await attachMedia(root, f)}\n\n`); }
    catch (e) { oops("No se pudo adjuntar")(e); } finally { setBusy(false); }
  };
  const jump = (line: number) => {
    const el = ref.current;
    if (!el) return;
    if (useStories.getState().mode === "read") useStories.setState({ mode: "split" });
    const pos = text.split("\n").slice(0, line).reduce((n, l) => n + l.length + 1, 0);
    requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = pos; const before = el.value.slice(0, pos).split("\n").length; el.scrollTop = (before - 2) * 20; });
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="flex items-center gap-1.5 truncate text-[12.5px] font-semibold text-fg"><BookText size={13} className="text-accent" />{note.name}</span>
        <span className="text-[11px] text-faint">{dirty ? "Guardando…" : "Guardado"}</span>
        <div className="flex-1" />
        <label className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[12px] text-fg-2 hover:bg-surface-2" title="Adjuntar imagen o vídeo">
          {busy ? <Loader2 size={13} className="animate-spin text-accent" /> : <ImagePlus size={13} />} <span className="hidden @min-[520px]:inline">Adjuntar</span>
          <input type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => { void attach(e.target.files); e.target.value = ""; }} />
        </label>
        {mode !== "edit" && locale && (
          <label className="flex items-center gap-1.5 text-[11.5px] text-muted" title="Idioma del visor · traduce los {CLAVE}">
            <Languages size={13} className="text-accent" />
            <select value={locale} onChange={(e) => useStories.setState({ viewLocale: e.target.value })}
              className="h-7 rounded-md bg-surface px-2 text-[12px] text-fg outline-none hover:bg-surface-2">
              {dlg.locales.map((l) => <option key={l} value={l}>{localeName(l)}</option>)}
            </select>
          </label>
        )}
        <div className="flex gap-0.5 rounded-lg bg-surface p-0.5" role="tablist">
          {MODES.map(([id, label, Icon]) => <button key={id} role="tab" aria-selected={mode === id} title={label} onClick={() => useStories.setState({ mode: id })} className={cn("grid h-6 w-7 place-items-center rounded-md", mode === id ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}><Icon size={13} /></button>)}
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        {chs.length > 0 && (
          <nav className="hidden w-44 shrink-0 flex-col overflow-y-auto border-r border-line bg-bg-2 py-2 @min-[640px]:flex">
            <div className="term-heading px-3 pb-1">Capítulos</div>
            {chs.map((c) => <button key={c.line} onClick={() => jump(c.line)} title={c.title} style={{ paddingLeft: 12 + (c.level - 1) * 12 }} className="truncate py-[3px] pr-2 text-left text-[12px] text-fg-2 hover:bg-surface-2 hover:text-fg">{c.title}</button>)}
          </nav>
        )}
        {mode !== "read" && (
          <textarea ref={ref} aria-label="Contenido de la nota" data-no-suggest spellCheck value={text} onChange={(e) => setText(e.target.value)}
            onDrop={(e) => { if (Array.from(e.dataTransfer.types).includes("Files")) { e.preventDefault(); void attach(e.dataTransfer.files); } }}
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void save(); } }}
            placeholder={"# Título\n\nEscribe tu historia. Usa ## para los capítulos.\nArrastra o adjunta imágenes y vídeos."}
            className={cn("min-h-0 min-w-0 flex-1 resize-none bg-term p-4 font-mono text-[13px] leading-relaxed text-fg-2 outline-none placeholder:text-faint", mode === "split" && "border-r border-line")} />
        )}
        {mode !== "edit" && (
          <div data-resize-hold className="min-h-0 min-w-0 flex-1 overflow-y-auto p-5 text-[13px] leading-relaxed text-fg-2">
            {text.trim() ? <RichText text={shown} root={root} /> : <p className="text-faint">Nada que previsualizar todavía.</p>}
          </div>
        )}
      </div>
    </section>
  );
}

const NO_NOTES: Note[] = [];

/** Historia panel: the project's markdown notes with chapters and attached media. */
function Historia({ root }: { root: string }) {
  const items = useStories((s) => s.items[root]) ?? NO_NOTES;
  const picked = useStories((s) => s.selected[root]);
  const [loaded, setLoaded] = useState(false);
  const note = items.find((n) => n.path === picked) ?? items[0];

  useEffect(() => {
    const look = () => void loadNotes(root).then(() => setLoaded(true), oops("No se pudieron leer las notas"));
    look();
    const t = window.setInterval(() => { if (!document.hidden) void loadNotes(root).catch(() => undefined); }, 2000);
    return () => window.clearInterval(t);
  }, [root]);

  const create = async () => {
    const title = await promptDialog({ title: "Nueva nota", label: "Título", value: "", placeholder: "La caída del héroe", okLabel: "Crear" });
    if (title) await createNote(root, title).catch(oops("No se pudo crear"));
  };

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-56 shrink-0 flex-col border-r border-line bg-bg-2">
        <div className="flex h-9 shrink-0 items-center justify-between px-3">
          <span className="text-[11.5px] font-semibold text-fg">Notas</span>
          <button onClick={() => void create()} className="flex h-6 items-center gap-1 rounded-md bg-surface-2 px-2 text-[11.5px] text-fg hover:bg-line"><Plus size={12} /> Nueva</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-1">{items.map((n) => <NoteRow key={n.path} root={root} note={n} active={n.path === note?.path} />)}</div>
      </aside>
      {note ? <NoteEditor key={note.path} root={root} note={note} /> : loaded && (
        <div className="grid flex-1 place-items-center p-8 text-center">
          <div className="max-w-sm">
            <Hash size={26} className="mx-auto text-accent" />
            <h2 className="mt-3 text-[15px] font-semibold text-fg">Crea tu primera historia</h2>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">Notas en markdown con capítulos, imágenes y vídeos. Se guardan en el proyecto y se comparten por git, y la IA puede leerlas como referencia.</p>
            <button onClick={() => void create()} className="btn-primary mt-4 h-8 rounded-md px-4 text-[12.5px]">Nueva nota</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Diálogos panel: a Godot translation table (one row per key, one column per language). */
function Dialogos({ root }: { root: string }) {
  const [d, setD] = useState<Dialogues>({ locales: [], rows: [] });
  const [version, setVersion] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let on = true;
    void loadDialogues(root).then((r) => { if (on) { setD(r.data); setVersion(r.version); setLoaded(true); } }, oops("No se pudieron leer los diálogos"));
    return () => { on = false; };
  }, [root]);

  const latest = useRef({ d, version });
  latest.current = { d, version };
  const save = async () => {
    const { d: cur, version: v } = latest.current;
    if (!cur.locales.length) return;
    setSaving(true);
    try { const nv = await saveDialogues(root, cur, v); setVersion(nv); latest.current.version = nv; setDirty(false); }
    catch (e) { oops("No se pudieron guardar los diálogos")(e); } finally { setSaving(false); }
  };
  useEffect(() => {
    if (!dirty) return;
    const t = window.setTimeout(() => void save(), 900);
    return () => window.clearTimeout(t);
  }, [d, dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (latest.current !== undefined) void save(); }, [root]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (next: Dialogues) => { setD(next); setDirty(true); };
  const setCell = (ri: number, loc: string, value: string) => edit({ ...d, rows: d.rows.map((r, i) => (i === ri ? { ...r, values: { ...r.values, [loc]: value } } : r)) });
  const setKey = (ri: number, key: string) => edit({ ...d, rows: d.rows.map((r, i) => (i === ri ? { ...r, key } : r)) });
  const addRow = () => edit({ ...d, rows: [...d.rows, { key: "", values: {} }] });
  const removeRow = (ri: number) => edit({ ...d, rows: d.rows.filter((_, i) => i !== ri) });

  const addLocale = async () => {
    const code = (await promptDialog({ title: "Añadir idioma", label: "Código del idioma (es, en, fr, pt_BR…)", value: "", placeholder: "en", okLabel: "Añadir" }))?.trim().replace(/-/g, "_");
    if (!code) return;
    if (!localeOk(code)) return oops("Código no válido")(new Error("Usa un código como es, en, fr o pt_BR"));
    if (d.locales.includes(code)) return;
    edit({ ...d, locales: [...d.locales, code] });
  };
  const removeLocale = async (loc: string) => {
    if (!(await confirmDialog({ title: `Quitar «${localeName(loc)}»`, message: `Se borrará la columna ${loc} de todos los diálogos. El juego dejará de tener ese idioma.`, okLabel: "Quitar", danger: true }))) return;
    edit({ ...d, locales: d.locales.filter((l) => l !== loc), rows: d.rows.map((r) => { const { [loc]: _, ...rest } = r.values; return { ...r, values: rest }; }) });
  };

  if (loaded && !d.locales.length) return (
    <div className="grid flex-1 place-items-center p-8 text-center">
      <div className="max-w-md">
        <Languages size={26} className="mx-auto text-accent" />
        <h2 className="mt-3 text-[15px] font-semibold text-fg">Diálogos multi-idioma</h2>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">Una tabla con una clave por línea y una columna por idioma. Se guarda como <code className="font-mono text-fg-2">{CSV_PATH}</code>, el CSV de traducción de Godot: en el juego usas <code className="font-mono text-fg-2">tr("CLAVE")</code> y sale en el idioma activo.</p>
        <button onClick={() => void addLocale()} className="btn-primary mt-4 h-8 rounded-md px-4 text-[12.5px]">Añadir primer idioma</button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-fg"><Languages size={13} className="text-accent" />Diálogos</span>
        <span className="text-[11px] text-faint">{saving ? "Guardando…" : dirty ? "Sin guardar" : "Guardado"}</span>
        <div className="flex-1" />
        <button onClick={() => void addLocale()} className="flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] text-fg-2 hover:bg-surface-2"><Plus size={13} /> Idioma</button>
        <button onClick={addRow} className="flex h-7 items-center gap-1.5 rounded-md bg-surface-2 px-2.5 text-[12px] text-fg hover:bg-line"><Plus size={13} /> Línea</button>
      </div>
      <div data-resize-hold className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-[12.5px]">
          <thead className="sticky top-0 z-10 bg-bg-2">
            <tr>
              <th className="sticky left-0 z-10 w-44 border-b border-r border-line bg-bg-2 px-2 py-2 text-left font-mono text-[11px] font-semibold text-muted">clave</th>
              {d.locales.map((loc) => (
                <th key={loc} className="min-w-52 border-b border-r border-line px-2 py-1.5 text-left">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate font-semibold text-fg">{localeName(loc)}</span>
                    <span className="font-mono text-[10px] text-faint">{loc}</span>
                    <button onClick={() => void removeLocale(loc)} title={`Quitar ${loc}`} className="ml-auto grid size-5 place-items-center rounded text-faint hover:bg-surface-2 hover:text-error"><X size={11} /></button>
                  </span>
                </th>
              ))}
              <th className="w-8 border-b border-line" />
            </tr>
          </thead>
          <tbody>
            {d.rows.map((row, ri) => (
              <tr key={ri} className="group">
                <td className="sticky left-0 z-10 border-b border-r border-line bg-bg align-top">
                  <input value={row.key} onChange={(e) => setKey(ri, e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} placeholder="NPC_SALUDO" spellCheck={false} className="w-44 bg-transparent px-2 py-2 font-mono text-[11.5px] text-accent outline-none placeholder:text-faint" />
                </td>
                {d.locales.map((loc) => (
                  <td key={loc} className="border-b border-r border-line align-top">
                    <textarea value={row.values[loc] ?? ""} onChange={(e) => setCell(ri, loc, e.target.value)} rows={2} data-no-suggest className="min-h-[2.5rem] w-full resize-y bg-transparent px-2 py-1.5 leading-snug text-fg-2 outline-none focus:bg-surface/40" />
                  </td>
                ))}
                <td className="border-b border-line align-top">
                  <button onClick={() => removeRow(ri)} title="Borrar línea" className="mt-1.5 grid size-6 place-items-center rounded text-faint opacity-0 hover:bg-surface-2 hover:text-error group-hover:opacity-100"><Trash2 size={12} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!d.rows.length && <p className="p-6 text-center text-[12.5px] text-faint">Aún no hay líneas. Pulsa «Línea» para empezar.</p>}
      </div>
      <p className="shrink-0 border-t border-line-soft px-3 py-1.5 text-[11px] text-faint">Se guarda en <code className="font-mono">{CSV_PATH}</code>. Abre el proyecto en Godot una vez para que importe las traducciones; luego <code className="font-mono">tr("CLAVE")</code> las muestra en el idioma activo.</p>
    </div>
  );
}

/** Right-side story chat (role "historia"): the AI reads and writes the notes and dialogues. */
function ChatSide({ root }: { root: string }) {
  const open = useStories((s) => s.chatOpen);
  const width = useStories((s) => s.chatWidth);
  const id = useStories((s) => s.chat[root]);
  useEffect(() => { storiesChat(root); }, [root]);
  const resize = useSplit("x", width, 300, 640, -1, (chatWidth) => useStories.setState({ chatWidth }));
  if (!open) return (
    <button onClick={() => useStories.setState({ chatOpen: true })} title="Abrir chat de historia" className="flex w-9 shrink-0 flex-col items-center gap-2 border-l border-line bg-bg-2 py-3 text-muted hover:text-fg">
      <MessageSquare size={15} />
    </button>
  );
  return (
    <>
      <div role="separator" aria-orientation="vertical" onPointerDown={resize} className="relative z-10 -mr-1.5 w-1.5 shrink-0 cursor-col-resize hover:bg-accent/60" />
      <aside style={{ width }} className="flex max-w-[55%] shrink-0 flex-col border-l border-line bg-bg-2">
        <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-3 text-[12.5px] font-semibold text-fg">
          <MessageSquare size={13} className="text-accent" /> Chat de historia
          <button onClick={() => useStories.setState({ chatOpen: false })} title="Ocultar chat" className="ml-auto grid size-6 place-items-center rounded text-faint hover:bg-surface-2 hover:text-fg"><X size={13} /></button>
        </div>
        <div className="min-h-0 flex-1">{id && <ChatView key={id} id={id} />}</div>
      </aside>
    </>
  );
}

const SECTIONS = [["historia", "Historia", BookText], ["dialogos", "Diálogos", Languages]] as const;

/** Stories/Notes tab: markdown notes and Godot dialogue translations, with an integrated story chat. */
export function StoriesView({ root }: { root: string }) {
  const section = useStories((s) => s.section);
  return (
    <div data-resize-hold className="absolute inset-0 flex min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-line bg-bg-2 px-2">
          {SECTIONS.map(([id, label, Icon]) => (
            <button key={id} onClick={() => useStories.setState({ section: id })} aria-current={section === id} className={cn("flex h-7 items-center gap-1.5 rounded-md px-3 text-[12px]", section === id ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface hover:text-fg-2")}>
              <Icon size={13} /> {label}
            </button>
          ))}
        </div>
        {section === "historia" ? <Historia root={root} /> : <Dialogos root={root} />}
      </div>
      <ChatSide root={root} />
    </div>
  );
}
