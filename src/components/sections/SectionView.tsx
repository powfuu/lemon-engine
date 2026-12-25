import { useOverlay } from "../../lib/useOverlay";
import { motion } from "framer-motion";
import { FilePlus, GitBranch, Hash, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fs, type FsEntry, type Roots } from "../../services/workspace";
import { useSettings } from "../../stores/settingsStore";
import { useGodot } from "../../features/godot/godotStore";
import { useDiscord } from "../../features/discord/discord";
import { ensureGameDir, readConfig, writeConfig } from "../../features/studio/studio";
import { useGameSlug } from "../../features/sections/useGame";
import { SCOPE_LABEL, SECTION_LABEL, sectionDir, sectionKey, type SectionId, type SectionScope } from "../../features/sections/sections";
import { useUi } from "../../stores/uiStore";
import { toast } from "../../stores/toastStore";
import { DiscordView } from "../discord/DiscordView";
import { InlineEdit } from "../ui/InlineEdit";
import { Select } from "../ui/Select";
import { EmptyLine, Panel, ViewHeader } from "../ui/primitives";
import { SECTION_ICON } from "./icons";

const IMG = /\.(png|jpe?g|gif|webp|bmp)$/i;
const TEXT = /\.(md|txt)$/i;
const MIME = (n: string) => (/\.png$/i.test(n) ? "png" : /\.jpe?g$/i.test(n) ? "jpeg" : n.split(".").pop()!.toLowerCase());
const slugify = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "nota";

function Thumb({ roots, file, onOpen }: { roots: Roots; file: FsEntry; onOpen: (src: string) => void }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let live = true;
    fs.readBase64(roots, file.path).then((b) => live && setSrc(`data:image/${MIME(file.name)};base64,${b}`), () => {});
    return () => { live = false; };
  }, [file.path, file.size]);
  return (
    <button onClick={() => src && onOpen(src)} title={file.name} className="group relative grid aspect-[4/3] place-items-center overflow-hidden rounded-lg bg-surface/50">
      {src && <img src={src} alt={file.name} draggable={false} className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />}
      <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-2 pb-1.5 pt-5 text-[11px] text-white opacity-0 transition-opacity group-hover:opacity-100">{file.name}</span>
    </button>
  );
}

function NoteEditor({ roots, file, changed }: { roots: Roots; file: FsEntry; changed: number }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<"" | "dirty" | "saved">("");
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (dirty.current) return;
    fs.read(roots, file.path).then((r) => setText(r.text), () => {});
  }, [file.path, changed]);
  const save = (t: string) => {
    setText(t);
    dirty.current = true;
    setState("dirty");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      fs.write(roots, file.path, t).then(() => { dirty.current = false; setState("saved"); }, (e) => toast({ kind: "error", title: "No se pudo guardar", detail: String(e) }));
    }, 800);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div className="rounded-lg bg-bg focus-within:ring-1 focus-within:ring-accent/40">
      <div className="flex h-7 items-center justify-between px-3 font-mono text-[11px] text-faint">
        <span>{file.name}</span>
        <span>{state === "dirty" ? "Guardando…" : state === "saved" ? "Guardado" : ""}</span>
      </div>
      <textarea value={text} onChange={(e) => save(e.target.value)} spellCheck={false} rows={Math.min(18, Math.max(5, text.split("\n").length + 1))} className="block w-full resize-y bg-transparent px-3 pb-3 font-mono text-[12.5px] leading-6 text-fg outline-none" />
    </div>
  );
}

export function SectionView({ scope, id }: { scope: SectionScope; id: SectionId }) {
  const studio = useSettings((s) => s.studioPath);
  const changed = useGodot((s) => s.studioChanged);
  const channels = useDiscord((s) => s.channels);
  const { slug, name } = useGameSlug();
  const [files, setFiles] = useState<FsEntry[]>([]);
  const [channel, setChannel] = useState("");
  const [zoom, setZoom] = useState<string | null>(null);
  useOverlay(!!zoom);
  const Icon = SECTION_ICON[id];
  const ready = !!studio && (scope === "global" || !!slug);
  const roots: Roots = { game: null, studio: studio || null };
  const dir = ready ? sectionDir(scope, id, slug ?? "") : "";
  const key = sectionKey(scope, id, slug ?? "");

  const load = useCallback(() => {
    if (ready) fs.list(roots, dir).then((l) => setFiles(l.filter((f) => !f.dir && f.name !== ".gitkeep")), () => setFiles([]));
  }, [ready, dir, studio]);
  useEffect(() => { if (ready && scope === "game") void ensureGameDir(slug!).then(load); else load(); }, [ready, dir]);
  useEffect(load, [changed]);
  useEffect(() => { if (studio) void readConfig().then((c) => setChannel(c.discord.channels[key] ?? "")); }, [studio, key, changed]);

  if (!studio) return <div className="p-8"><EmptyLine icon={Icon}>Configura el estudio en Ajustes para usar las secciones.</EmptyLine></div>;
  if (!ready) return <div className="p-8"><EmptyLine icon={Icon}>Abre un proyecto para ver las secciones del juego.</EmptyLine></div>;

  const newNote = async (title: string) => {
    try {
      await fs.write(roots, `${dir}/${slugify(title)}.md`, `# ${title}\n\n`, "");
      load();
    } catch (e) {
      toast({ kind: "error", title: "No se pudo crear la nota", detail: String(e) });
    }
  };
  const pick = async (v: string) => {
    setChannel(v);
    try {
      const cfg = await readConfig();
      const next = { ...cfg.discord.channels };
      if (v) next[key] = v; else delete next[key];
      await writeConfig({ ...cfg, discord: { ...cfg.discord, channels: next } });
    } catch (e) {
      toast({ kind: "error", title: "No se pudo guardar el canal", detail: String(e) });
    }
  };
  const notes = files.filter((f) => TEXT.test(f.name));
  const images = files.filter((f) => IMG.test(f.name));
  const others = files.filter((f) => !TEXT.test(f.name) && !IMG.test(f.name));

  return (
    <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-4 px-8 py-8">
        <ViewHeader eyebrow={`secciones / ${SCOPE_LABEL[scope].toLowerCase()}`} title={SECTION_LABEL[id]} subtitle={scope === "game" ? `Juego: ${name ?? slug}` : "Compartido por todos los juegos"} />
        <Panel title="notas" count={notes.length} icon={<Icon size={13} className="text-faint" />}>
          <div className="space-y-3">
            {notes.length === 0 && <EmptyLine icon={FilePlus}>Sin notas todavía.</EmptyLine>}
            {notes.map((f) => <NoteEditor key={f.path} roots={roots} file={f} changed={changed} />)}
            <InlineEdit value="+ Nueva nota" label="nota" onCommit={(v) => void newNote(v)} className="px-1 font-mono text-[12px] text-accent" />
          </div>
        </Panel>
        {(images.length > 0 || others.length > 0) && (
          <Panel title="archivos" count={images.length + others.length}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {images.map((f) => <Thumb key={f.path} roots={roots} file={f} onOpen={setZoom} />)}
            </div>
            {others.map((f) => (
              <div key={f.path} className="mt-2 flex items-center gap-2 font-mono text-[12px] text-muted"><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="text-faint">{Math.max(1, Math.round(f.size / 1024))} KB</span></div>
            ))}
          </Panel>
        )}
        <Panel title="canal de discord" icon={<Hash size={13} className="text-faint" />}>
          <div className="space-y-3">
            <Select value={channel} ariaLabel="Canal de Discord" onChange={(v) => void pick(v)} options={[{ value: "", label: "Sin canal" }, ...channels.map((c) => ({ value: c.id, label: `#${c.name}`, group: c.parentName ?? undefined }))]} />
            {channel && <div className="h-80 overflow-hidden rounded-lg bg-surface-2/60"><DiscordView key={channel} channelId={channel} compact /></div>}
          </div>
        </Panel>
        <div className="flex items-center justify-between pb-6 font-mono text-[11.5px] text-faint">
          <span>Se comparte con commit + push del Estudio</span>
          <button onClick={() => useUi.getState().set({ bottomOpen: true, bottomTab: "git" })} className="flex items-center gap-1 text-accent hover:underline"><GitBranch size={12} /> Ver Git</button>
        </div>
      </div>
      {zoom && (
        <div className="fixed inset-0 z-[96] grid place-items-center bg-black/90 p-10" onClick={() => setZoom(null)}>
          <button aria-label="Cerrar" className="absolute right-4 top-4 grid size-8 place-items-center rounded-md text-white hover:bg-white/10"><X size={16} /></button>
          <img src={zoom} alt="" className="max-h-full max-w-full rounded-md object-contain shadow-2xl" />
        </div>
      )}
    </motion.div>
  );
}
