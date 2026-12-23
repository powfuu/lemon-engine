import { AnimatePresence, motion } from "framer-motion";
import { rise } from "../../lib/motion";
import { ArrowDownUp, ArrowRight, Folder, FolderOpen, FolderPlus, Gamepad2, GitBranch, Plus, RefreshCw, Search, Settings, Smartphone, X } from "lucide-react";
import { useState } from "react";
import { useLibrary, useSortedLibrary } from "../../features/library/libraryStore";
import { basename } from "../../lib/platform";
import type { LibraryItem } from "../../services/library";
import { windowDragProps } from "../../hooks/useWindowDrag";
import { windowControlsPad } from "../layout/WindowControls";
import { BrandName, LogoMark } from "../ui/Logo";
import { useRemote } from "../../features/remote/remote";
import { Select } from "../ui/Select";
import { NewProjectDialog } from "./NewProjectDialog";
import "./library.css";

const formatDate = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" });
const displayPath = (path: string) => path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");

function ProjectCard({ item, copies, onOpen, index }: { item: LibraryItem; copies: number; onOpen: () => void; index: number }) {
  const initials = item.name.trim().split(/\s+/).slice(0, 2).map((part) => [...part][0]).join("").toUpperCase();
  const palette = ["citrus", "violet", "lagoon", "ember"];
  const tone = palette[[...item.name].reduce((n, ch) => n + (ch.codePointAt(0) ?? 0), 0) % palette.length];
  const [iconFailed, setIconFailed] = useState(false);
  return (
    <motion.button {...rise(index)} type="button" className="library-project group" onClick={onOpen} title={displayPath(item.path)} aria-label={`Abrir ${item.name}`}>
      <div className={`library-project-art ${tone}`} aria-hidden="true">
        {item.icon && !iconFailed
          ? <img src={item.icon} loading="lazy" decoding="async" alt="" onError={() => setIconFailed(true)} />
          : <span>{initials || <Gamepad2 size={26} />}</span>}
      </div>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <div className="flex w-full min-w-0 items-center gap-2">
          <span className="truncate text-[17px] font-semibold tracking-tight text-fg">{item.name}</span>
          {copies > 0 && <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-muted bg-surface-2" title="Copias con el mismo nombre">+{copies}</span>}
        </div>
        <span className="w-full truncate text-[12px] text-muted">{displayPath(item.path)}</span>
        <div className="mt-1 flex w-full flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
          {item.version && <span className="library-project-meta"><Gamepad2 size={13} /> Godot {item.version}</span>}
          {item.branch && <span className="library-project-meta max-w-32"><GitBranch size={13} className="shrink-0" /><span className="truncate">{item.branch}</span></span>}
          {item.modified > 0 && <span>Modificado el {formatDate.format(item.modified * 1000)}</span>}
        </div>
      </div>
      <span className="library-project-arrow" aria-hidden="true"><ArrowRight size={17} /></span>
    </motion.button>
  );
}

export function LibraryView({ onSettings }: { onSettings: () => void }) {
  const { roots, sort, scanning, scan, addRootFromDialog, removeRoot, setSort, open } = useLibrary();
  const items = useSortedLibrary();
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const q = query.trim().toLocaleLowerCase();
  const visible = q ? items.filter(({ item }) => [item.name, displayPath(item.path), item.branch].some((value) => value?.toLocaleLowerCase().includes(q))) : items;

  return (
    <div className="library-shell flex h-full flex-col">
      <header {...windowDragProps} style={windowControlsPad} className="library-titlebar">
        <BrandName className="text-[15px]" />
        <div className="flex-1" />
        <button type="button" onClick={() => useRemote.getState().open()} title="Control desde el móvil" aria-label="Control desde el móvil" className="library-icon"><Smartphone size={17} /></button>
        <button type="button" onClick={onSettings} title="Ajustes" aria-label="Ajustes" className="library-icon"><Settings size={17} /></button>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="library-sidebar">
          <div className="flex items-center gap-2.5 rounded-xl bg-accent/10 px-3 py-2.5 text-[13px] font-semibold text-fg">
            <FolderOpen size={17} className="text-accent" /> Biblioteca
          </div>
          <div className="mt-8 flex items-center justify-between gap-1 px-2">
            <h2 className="text-[12px] font-semibold text-muted">Carpetas de búsqueda</h2>
            <button type="button" className="library-icon !size-7" aria-label="Añadir carpeta" title="Añadir carpeta" onClick={() => void addRootFromDialog()}><Plus size={15} /></button>
          </div>
          {roots.length ? (
            <ul className="mt-2 space-y-1">
              {roots.map((root) => (
                <li key={root} className="group flex items-center gap-2 rounded-xl px-2.5 py-2 hover:bg-surface">
                  <Folder size={15} className="shrink-0 text-muted" />
                  <div className="min-w-0 flex-1" title={displayPath(root)}>
                    <div className="truncate text-[13px] text-fg-2">{basename(displayPath(root))}</div>
                    <div className="truncate text-[10px] text-muted">{displayPath(root)}</div>
                  </div>
                  <button type="button" onClick={() => removeRoot(root)} aria-label={`Quitar ${basename(root)}`} title="Quitar de la biblioteca" className="library-icon !size-7 shrink-0 opacity-60 hover:!text-error group-hover:opacity-100"><X size={13} /></button>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 px-2 text-[12px] leading-relaxed text-muted">Añade una carpeta para encontrar sus proyectos de Godot.</p>}
        </aside>

        <main className="min-w-0 flex-1 overflow-auto">
          <div className="library-content">
            <section className="library-hero" aria-labelledby="library-title">
              <div className="library-hero-art" aria-hidden="true"><LogoMark size={124} /></div>
              <div className="library-hero-content">
                <img src="/lemonstudioimg.webp" alt="Lemon Studio" className="library-studio-mark" />
                <h1 id="library-title" className="library-hero-title">Biblioteca de <span>proyectos</span></h1>
                <p className="library-hero-description">Crea un juego de Godot o añade la carpeta de uno que ya tengas.</p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <button type="button" onClick={() => setCreating(true)} className="library-create"><Plus size={17} /> Nuevo proyecto</button>
                  <button type="button" onClick={() => void addRootFromDialog()} className="library-secondary"><FolderPlus size={16} /> Añadir carpeta</button>
                </div>
              </div>
            </section>

            <section aria-labelledby="projects-title" className="mt-8">
              <div className="library-toolbar">
                <div className="mr-auto flex items-center gap-2.5">
                  <h2 id="projects-title" className="text-[20px] font-semibold tracking-tight text-fg">Proyectos</h2>
                  <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] tabular-nums text-fg-2" aria-label={`${visible.length} proyectos`}>{visible.length}</span>
                </div>
                <label className="library-search">
                  <Search size={16} className="shrink-0 text-muted" />
                  <input aria-label="Buscar proyectos" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar proyectos…" />
                  {query && <button type="button" aria-label="Limpiar búsqueda" onClick={() => setQuery("")}><X size={14} /></button>}
                </label>
                <div className="flex items-center gap-1.5"><ArrowDownUp size={14} className="text-muted" />
                  <Select ariaLabel="Ordenar proyectos" className="w-36" value={sort} onChange={setSort} options={[{ value: "recent", label: "Más recientes" }, { value: "name", label: "Nombre" }]} />
                </div>
                <button type="button" onClick={() => void scan()} title="Volver a escanear" aria-label="Volver a escanear" disabled={scanning} className="library-icon library-refresh"><RefreshCw size={15} className={scanning ? "animate-spin" : undefined} /></button>
              </div>

              {visible.length ? (
                <div className="library-project-grid">
                  {visible.map(({ item, copies }, i) => <ProjectCard key={item.path} index={i} item={item} copies={copies} onOpen={() => open(item.path)} />)}
                </div>
              ) : (
                <div className="library-empty" role="status">
                  {q ? <Search size={24} /> : scanning ? <RefreshCw size={24} className="animate-spin" /> : <FolderOpen size={24} />}
                  <p className="text-[15px] font-semibold text-fg">{scanning ? "Buscando proyectos…" : q ? "No hay proyectos que coincidan" : "Todavía no hay proyectos"}</p>
                  {!scanning && (q
                    ? <button type="button" onClick={() => setQuery("")} className="text-accent hover:underline">Limpiar búsqueda</button>
                    : <p className="text-muted">Crea un proyecto o añade una carpeta que contenga juegos de Godot.</p>)}
                </div>
              )}
            </section>
          </div>
        </main>
      </div>
      <AnimatePresence>{creating && <NewProjectDialog key="new" onClose={() => setCreating(false)} />}</AnimatePresence>
    </div>
  );
}
