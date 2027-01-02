import { AttachButton, pasteFiles } from "../ui/AttachButton";
import { FileActions } from "./DeleteFile";
import { useStudio } from "../../features/studio/studio";
import { copyAsset, projectFile, startDrag, toAgent } from "../../features/studio/transfers";
import { Copy, Paperclip, X, FolderInput, Clapperboard, ExternalLink, File, Film, Image as ImageIcon, LayoutGrid, Music, RefreshCw, Search, Type, Video } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { gifSheet } from "../../features/studio/gif";
import { assetUrl, dataUrl, fmtSize, imageUrl, KIND_LABEL, useAssets, type Asset, type AssetKind } from "../../features/studio/assets";
import { gifResource, NEW_SPRITE_FRAMES } from "../../features/studio/spriteFrames";
import { fs } from "../../services/workspace";
import { importDest, importable, uniqueName } from "../../features/studio/importAssets";
import { isDiscordDrag, dropDiscord } from "../../features/studio/discordDrop";
import { useUi } from "../../stores/uiStore";
import { toast } from "../../stores/toastStore";
import { openFile } from "../../lib/openFile";
import { cn } from "../../lib/cn";
import { create } from "zustand";

const ICON: Record<AssetKind, typeof File> = {
  sprite: ImageIcon, background: ImageIcon, tileset: LayoutGrid, ui: ImageIcon, animation: Film, audio: Music, video: Video, font: Type, scene: Clapperboard, file: File,
};
const IMAGE_KINDS: AssetKind[] = ["sprite", "background", "tileset", "ui"];

/** Lazily loads a thumbnail when the card scrolls into view. */
function Thumb({ root, a }: { root: string; a: Asset }) {
  const ref = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if ((!IMAGE_KINDS.includes(a.kind) && a.kind !== "video") || a.size > 8 * 1048576) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      void (a.kind === "video" ? assetUrl(root, a.path) : imageUrl(root, a.path)).then(setUrl, () => undefined);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [root, a]);
  const Icon = ICON[a.kind];
  return (
    <div ref={ref} className="relative h-full w-full overflow-hidden bg-[conic-gradient(var(--color-surface)_25%,var(--color-bg-2)_0_50%,var(--color-surface)_0_75%,var(--color-bg-2)_0)] bg-[length:12px_12px]">
      {url && a.kind === "video" ? <video src={url} muted playsInline preload="metadata" className="absolute inset-0 h-full w-full object-contain" /> : url ? <img draggable={false} src={url} alt="" loading="lazy" decoding="async" onLoad={(e) => e.currentTarget.classList.remove("opacity-0")} className="absolute inset-0 h-full w-full object-contain p-1.5 opacity-0 transition-opacity duration-200 [image-rendering:pixelated]" /> : <div className="grid h-full place-items-center"><Icon size={22} className="text-faint" /></div>}
    </div>
  );
}

const name = (p: string) => p.split("/").pop()!;

/** Opens a file in the right center tab (animation editor for SpriteFrames, viewer otherwise). */
export const openAsset = (path: string) => useUi.getState().openDoc({ kind: "file", path });

interface Dropped { rel: string; file: File }

/** Reads every file under the dropped entries (folders recursively), with paths relative to the drop. */
async function collect(entries: FileSystemEntry[]): Promise<Dropped[]> {
  const out: Dropped[] = [];
  const walk = async (e: FileSystemEntry, path: string): Promise<void> => {
    if (e.isFile) {
      const file = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
      out.push({ rel: path, file });
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      // readEntries returns batches (~100); keep reading until empty.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const c of batch) await walk(c, `${path}/${c.name}`);
      }
    }
  };
  for (const e of entries) await walk(e, e.name);
  return out;
}

async function toBase64(f: File): Promise<string> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const MAX_FILE = 10 * 1048576;

/** Copies dropped folders/files into the project's art/ (or assets/) folder without overwriting anything. */
export async function importDropped(root: string, entries: FileSystemEntry[] | File[], onProgress: (done: number, total: number) => void) {
  const roots = { game: root, studio: null };
  const top = await fs.list(roots, "").then((l) => l.map((e) => e.name), () => [] as string[]);
  const dest = importDest(top);
  const inDest = await fs.list(roots, dest).then((l) => l.map((e) => e.name), () => [] as string[]);
  const picked = entries[0] instanceof File ? (entries as File[]).map((file) => ({ file, rel: file.name })) : await collect(entries as FileSystemEntry[]);
  const files = picked.filter((d) => importable(d.rel));
  const renamed = new Map<string, string>();
  const taken = [...inDest];
  for (const e of entries) {
    const n = uniqueName(e.name, taken);
    taken.push(n);
    renamed.set(e.name, n);
  }
  let done = 0;
  const skipped: string[] = [];
  for (const d of files) {
    const [first, ...rest] = d.rel.split("/");
    const rel = [dest, renamed.get(first!) ?? first, ...rest].join("/");
    if (d.file.size > MAX_FILE) skipped.push(d.rel);
    else await fs.writeBase64(roots, rel, await toBase64(d.file));
    onProgress(++done, files.length);
  }
  return { dest, names: [...renamed.values()], count: files.length - skipped.length, skipped };
}

const PAGE = 60; // render the grid in chunks so thousands of assets never mount at once (that lagged)

/** Filter, search and thumbnail size outlive the tab: leaving Assets and coming back keeps them. */
const useAssetView = create<{ kind: AssetKind | "all"; q: string; size: number }>()(() => ({ kind: "all", q: "", size: 112 }));
const setKind = (kind: AssetKind | "all") => useAssetView.setState({ kind });
const setQ = (q: string) => useAssetView.setState({ q });
const setSize = (size: number) => useAssetView.setState({ size });

export function AssetBrowser({ root }: { root: string }) {
  const { items, loading, load } = useAssets();
  const { kind, q, size } = useAssetView();
  const tick = useStudio((s) => s.tick);
  const [selected, setSelected] = useState<string>();
  const sel = items.find((item) => item.path === selected);
  const actions = (a: Asset) => {
    const item = projectFile(root, a);
    const failed = (err: unknown) => toast({ kind: "error", title: "No se pudo completar la acción", detail: String(err) });
    return [
      { icon: Paperclip, label: "Agregar al agente", onSelect: () => void toAgent([item]).catch(failed) },
      { icon: Copy, label: item.image ? "Copiar" : "Copiar ruta", onSelect: () => void copyAsset(root, item).catch(failed) },
    ];
  };
  const drag = (a: Asset) => ({ draggable: true, onDragStart: (e: React.DragEvent) => startDrag(e, projectFile(root, a)) });
  const setSel = (asset?: Asset) => setSelected(asset?.path);
  useEffect(() => { void load(root).catch((e) => toast({ kind: "error", title: "No se pudieron leer los assets", detail: String(e) })); }, [root, load, tick]);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [destName, setDestName] = useState("assets");
  useEffect(() => { void fs.list({ game: root, studio: null }, "").then((l) => setDestName(importDest(l.map((e) => e.name))), () => undefined); }, [root]);
  const hasFiles = (e: React.DragEvent) => isDiscordDrag(e) || Array.from(e.dataTransfer.types).includes("Files");
  const onDrop = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    if (isDiscordDrag(e)) return dropDiscord(e, root);
    // Entries must be taken synchronously, before any await.
    const entries = Array.from(e.dataTransfer.items).map((i) => i.webkitGetAsEntry()).filter((x): x is FileSystemEntry => !!x);
    void importFiles(entries.length ? entries : Array.from(e.dataTransfer.files));
  };
  const importFiles = async (entries: FileSystemEntry[] | File[]) => {
    if (!entries.length || progress) return;
    setProgress({ done: 0, total: 0 });
    await importDropped(root, entries, (done, total) => setProgress({ done, total }))
      .then(async (r) => {
        await load(root);
        if (r.count) toast({ kind: "success", title: `${r.count} ${r.count === 1 ? "archivo añadido" : "archivos añadidos"} a ${r.dest}/`, detail: r.names.join(", ") });
        if (r.skipped.length) toast({ kind: "error", title: `${r.skipped.length} archivos demasiado grandes (más de 10 MB) no se copiaron`, detail: r.skipped.slice(0, 5).join("\n") });
        if (!r.count && !r.skipped.length) toast({ kind: "error", title: "No había archivos que importar" });
      }, (err) => toast({ kind: "error", title: "No se pudo importar", detail: String(err) }))
      .finally(() => setProgress(null));
  };

  const counts = useMemo(() => items.reduce<Record<string, number>>((m, a) => ({ ...m, [a.kind]: (m[a.kind] ?? 0) + 1 }), {}), [items]);
  const list = useMemo(() => items.filter((a) => (kind === "all" || a.kind === kind) && a.path.toLowerCase().includes(q.toLowerCase())), [items, kind, q]);

  // Incremental rendering: show a first page, then load more as the bottom sentinel scrolls into view.
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => { setShown(PAGE); if (scrollRef.current) scrollRef.current.scrollTop = 0; }, [kind, q, root]);
  const visible = useMemo(() => list.slice(0, shown), [list, shown]);
  useEffect(() => {
    const rootEl = scrollRef.current, el = sentinelRef.current;
    if (!rootEl || !el) return;
    const io = new IntersectionObserver((es) => { if (es[0]?.isIntersecting) setShown((s) => s + PAGE); }, { root: rootEl, rootMargin: "500px" });
    io.observe(el);
    return () => io.disconnect();
  }, [list.length, shown]);

  const newAnimation = async (from: Asset) => {
    const base = from.path.replace(/\.[^.]+$/, "");
    const target = `${base}_frames.tres`;
    try {
      if (/\.gif$/i.test(from.path)) {
        const roots = { game: root, studio: null };
        const sheet = gifSheet(await dataUrl(root, from.path));
        const atlas = base + "_atlas.png";
        const resource = gifResource(sheet, atlas);
        await fs.writeBase64(roots, atlas, sheet.png.split(",")[1]!, "");
        await fs.write(roots, target, resource, "");
        await load(root);
        useUi.getState().openDoc({ kind: "file", path: target });
        return;
      }
      await fs.write({ game: root, studio: null }, target, NEW_SPRITE_FRAMES);
      await load(root);
      useUi.getState().openDoc({ kind: "file", path: target });
      useUi.getState().setSheetSeed(`res://${from.path}`);
    } catch (e) {
      toast({ kind: "error", title: "No se pudo crear la animación", detail: String(e) });
    }
  };

  return (
    <div
      data-resize-hold
      className="absolute inset-0 flex"
      onDragEnter={(e) => { if (hasFiles(e)) { e.preventDefault(); setDragging(true); } }}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={onDrop} onPaste={(e) => pasteFiles(e, importFiles)}
    >
      {(dragging || progress) && (
        <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-xl border-2 border-dashed border-accent/70 bg-bg/75 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-2 text-center">
            <FolderInput size={30} className="text-accent" />
            {progress ? (
              <>
                <div className="text-[14px] font-semibold text-fg">Importando {progress.total ? `${progress.done} / ${progress.total}` : "…"}</div>
                <div className="h-1.5 w-56 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-accent transition-[width]" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 5}%` }} /></div>
              </>
            ) : (
              <>
                <div className="text-[14px] font-semibold text-fg">Suelta para añadir al proyecto</div>
                <div className="text-[12px] text-muted">Carpetas y archivos se copian en <span className="font-mono text-fg-2">{destName}/</span> · nunca se sobrescribe nada</div>
              </>
            )}
          </div>
        </div>
      )}
      <aside className="flex w-44 shrink-0 flex-col gap-0.5 border-r border-line-soft p-2 text-[12.5px]">
        {(["all", ...Object.keys(KIND_LABEL)] as (AssetKind | "all")[]).map((k) => (
          <button key={k} onClick={() => setKind(k)} className={cn("flex items-center justify-between rounded-md px-2.5 py-1.5", kind === k ? "bg-accent/15 text-fg" : "text-fg-2 hover:bg-surface")}>
            <span>{k === "all" ? "Todo" : KIND_LABEL[k]}</span>
            <span className="text-[11px] text-faint">{k === "all" ? items.length : counts[k] ?? 0}</span>
          </button>
        ))}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line-soft px-3">
          <AttachButton accept={importFiles} disabled={!!progress} label="Importar archivos al juego" />
          <label className="flex h-7 min-w-0 w-64 items-center gap-2 rounded-md bg-bg px-2 focus-within:ring-1 focus-within:ring-accent">
            <Search size={13} className="text-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar assets" className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-faint" />
          </label>
          <span className="text-[11.5px] text-faint">{list.length} elementos</span>
          <span className="hidden items-center gap-1 text-[11px] text-faint lg:flex"><FolderInput size={12} /> Arrastra archivos o imágenes de Discord</span>
          <div className="flex-1" />
          <input type="range" min={72} max={220} value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label="Tamaño de miniaturas" className="w-28 accent-[var(--color-accent)]" />
          <button onClick={() => void load(root)} title="Volver a escanear" className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><RefreshCw size={13} className={loading ? "animate-spin" : undefined} /></button>
        </div>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto p-3">
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
            {visible.map((a) => (
              <FileActions key={a.path} root={root} path={a.path} references={a.usedBy} actions={actions(a)}>
              <button
                {...drag(a)} onClick={() => setSel(a)}
                onDoubleClick={() => openAsset(a.path)}
                title={a.path}
                className={cn("flex w-full flex-col overflow-hidden rounded-md text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent", sel?.path === a.path ? "bg-accent/15 ring-1 ring-accent/70" : "bg-surface hover:bg-surface-2")}
              >
                <div style={{ height: size * 0.8 }} className="w-full"><Thumb root={root} a={a} /></div>
                <div className="w-full min-w-0 px-2 py-1.5">
                  <div className="truncate text-[11.5px] text-fg">{name(a.path)}</div>
                  <div className="truncate text-[10.5px] text-faint">{a.width ? `${a.width}×${a.height}` : KIND_LABEL[a.kind]}</div>
                </div>
              </button>
              </FileActions>
            ))}
          </div>
          {shown < list.length && <div ref={sentinelRef} className="flex items-center justify-center py-6 text-[11.5px] text-faint"><RefreshCw size={13} className="mr-1.5 animate-spin" />Cargando más… ({visible.length}/{list.length})</div>}
          {!list.length && !loading && <div className="flex flex-col items-center gap-2 py-16 text-center text-[12.5px] text-faint"><FolderInput size={22} />No hay assets en esta categoría.<span className="text-muted">Arrastra aquí carpetas o archivos desde el Finder para añadirlos.</span></div>}
        </div>
      </div>
      {sel && (
        <aside className="flex w-72 shrink-0 flex-col border-l border-line-soft">
          <div className="relative h-48 shrink-0 border-b border-line-soft">
            <div className="h-full cursor-grab" {...drag(sel)}><Thumb key={sel.path} root={root} a={sel} /></div>
            <button aria-label="Cerrar detalles" title="Cerrar detalles" onClick={() => setSel()}
              className="absolute right-2 top-2 grid size-7 place-items-center rounded-full bg-black/75 text-white hover:bg-black"><X size={15} /></button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-[12px]">
            <div>
              <div className="selectable break-all text-[13px] font-semibold text-fg">{name(sel.path)}</div>
              <div className="selectable break-all text-[11px] text-faint">res://{sel.path}</div>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-muted">
              <dt>Tipo</dt><dd className="text-fg-2">{KIND_LABEL[sel.kind]}</dd>
              {sel.width && <><dt>Tamaño</dt><dd className="text-fg-2">{sel.width} × {sel.height} px</dd></>}
              <dt>Peso</dt><dd className="text-fg-2">{fmtSize(sel.size)}</dd>
            </dl>
            <div className="flex flex-col gap-1.5">
              <button onClick={() => openAsset(sel.path)} className="h-8 shrink-0 rounded-md btn-primary text-[12px]">{sel.kind === "animation" ? "Editar animaciones" : "Abrir"}</button>
              <div className="flex gap-1.5">
                {actions(sel).map(({ icon: Icon, label, onSelect }) => (
                  <button key={label} onClick={onSelect} className="flex h-8 grow items-center justify-center gap-1.5 rounded-md bg-surface-2/60 text-xs hover:bg-surface-2">
                    <Icon size={13} />{label}
                  </button>
                ))}
              </div>
              {IMAGE_KINDS.includes(sel.kind) && <button onClick={() => void newAnimation(sel)} className="h-8 rounded-md text-[12px] hover:bg-surface-2 bg-surface-2/60">{/\.gif$/i.test(sel.path) ? "Crear animación desde GIF" : "Crear animación desde spritesheet"}</button>}
              <button onClick={() => void openFile(root, sel.path)} className="flex h-8 items-center justify-center gap-1.5 rounded-md text-[12px] text-muted hover:bg-surface-2 hover:text-fg bg-surface-2/60"><ExternalLink size={12} /> Abrir con la app del sistema</button>
            </div>
            <div>
              <div className="term-heading mb-1.5">Usado en ({sel.usedBy.length})</div>
              {sel.usedBy.length ? sel.usedBy.map((u) => (
                <button key={u} onClick={() => openAsset(u)} className="block w-full truncate rounded px-1.5 py-1 text-left text-fg-2 hover:bg-surface">{u}</button>
              )) : <div className="text-faint">No se usa en ninguna escena ni script.</div>}
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
