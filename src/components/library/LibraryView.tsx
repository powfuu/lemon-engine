import { motion } from "framer-motion";
import { FolderPlus, GitBranch, Plus, RefreshCw, Settings, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useLibrary, useSortedLibrary } from "../../features/library/libraryStore";
import type { LibraryItem } from "../../services/library";
import { windowDragProps } from "../../hooks/useWindowDrag";
import { windowControlsPad } from "../layout/WindowControls";
import { LogoMark } from "../ui/Logo";
import { Select } from "../ui/Select";
import { NewProjectDialog } from "./NewProjectDialog";

const date = (secs: number) => new Date(secs * 1000).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });

function ProjectCard({ item, copies, onOpen, root }: { item: LibraryItem; copies: number; onOpen: () => void; root?: string }) {
  const rel = root && item.path.startsWith(root) ? item.path.slice(root.length).replace(/^[\\/]/, "") : item.path;
  return (
    <motion.button
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
      onClick={onOpen}
      title={item.path}
      className="panel group flex flex-col text-left transition duration-200 hover:-translate-y-1 hover:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_55%,transparent),0_18px_40px_-16px_rgb(0_0_0/0.9),0_0_32px_-12px_var(--color-accent)]"
    >
      <div className="relative grid aspect-[16/10] place-items-center overflow-hidden bg-[radial-gradient(circle_at_50%_35%,color-mix(in_srgb,var(--color-accent)_9%,var(--color-surface-2)),var(--color-bg)_75%)]">
        {item.icon ? (
          <img src={item.icon} alt="" className="h-20 w-20 object-contain drop-shadow-lg [image-rendering:pixelated] group-hover:scale-105 transition-transform" />
        ) : (
          <span className="text-4xl font-semibold text-faint">{item.name.slice(0, 1).toUpperCase()}</span>
        )}
        {copies > 0 && <span className="absolute left-2 top-2 rounded bg-bg/80 px-1.5 py-0.5 text-[10.5px] text-muted" title="Copias ocultas con el mismo nombre">+{copies} {copies === 1 ? "copia" : "copias"}</span>}
        {item.version && <span className="absolute right-2 top-2 rounded-md bg-bg/70 px-1.5 py-0.5 font-mono text-[10px] tracking-wide text-fg-2 backdrop-blur">GODOT {item.version}</span>}
      </div>
      <div className="flex flex-col gap-1 border-t border-line-soft px-3.5 py-3">
        <div className="truncate text-[13.5px] font-semibold text-fg">{item.name}</div>
        <div className="truncate text-[11px] text-faint" title={item.path}>{rel || "."}</div>
        <div className="flex flex-col text-[11.5px] text-muted">
          <span className="truncate">Editado {date(item.modified)}</span>
          <span className="truncate text-faint">Creado {date(item.created)}</span>
        </div>
        {item.branch && (
          <div className="flex items-center gap-1 text-[11px] text-faint"><GitBranch size={11} />{item.branch}</div>
        )}
      </div>
    </motion.button>
  );
}

export function LibraryView({ onSettings }: { onSettings: () => void }) {
  const { roots, sort, scanning, scan, addRootFromDialog, removeRoot, setSort, open } = useLibrary();
  const items = useSortedLibrary();
  const [creating, setCreating] = useState(false);

  useEffect(() => { void scan(); }, [scan]);

  return (
    <div className="app-canvas flex h-full flex-col">
      <header {...windowDragProps} style={windowControlsPad} className="flex h-14 shrink-0 items-center gap-3 border-b border-line-soft bg-bg/40 px-5 backdrop-blur">
        <LogoMark size={20} />
        <div className="text-[14px] font-semibold tracking-tight">Lemon Engine</div>
        <div className="mx-2 h-5 w-px bg-line" />
        <div className="text-[13px] text-muted">Biblioteca de proyectos</div>
        <div className="flex-1" />
        <button onClick={onSettings} title="Ajustes" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><Settings size={16} /></button>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-64 shrink-0 flex-col gap-4 border-r border-line bg-bg-2 p-4">
          <button onClick={() => setCreating(true)} className="flex h-9 items-center justify-center gap-2 rounded-md btn-primary text-[13px]">
            <Plus size={15} /> Nuevo proyecto
          </button>
          <div>
            <div className="term-heading mb-2">Carpetas de búsqueda</div>
            <div className="flex flex-col gap-1">
              {roots.map((r) => (
                <div key={r} className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] text-fg-2 hover:bg-surface">
                  <span className="min-w-0 flex-1 truncate" title={r}>{r.replace(/^\/Users\/[^/]+/, "~")}</span>
                  <button onClick={() => removeRoot(r)} title="Quitar carpeta" className="text-faint opacity-0 hover:text-error group-hover:opacity-100"><X size={13} /></button>
                </div>
              ))}
              <button onClick={() => void addRootFromDialog()} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] text-muted hover:bg-surface hover:text-fg">
                <FolderPlus size={14} /> Añadir carpeta…
              </button>
            </div>
          </div>
          <p className="mt-auto text-[11.5px] leading-relaxed text-faint">
            Lemon Engine busca automáticamente todos los proyectos de Godot (<code>project.godot</code>) dentro de estas carpetas.
          </p>
        </aside>

        <main className="min-w-0 flex-1 overflow-auto p-6">
          <div className="mb-5 flex items-center gap-3">
            <h1 className="text-[20px] font-semibold tracking-tight">Proyectos</h1>
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11.5px] text-muted">{items.length}</span>
            <div className="flex-1" />
            <Select
              ariaLabel="Ordenar"
              className="w-40"
              value={sort}
              onChange={setSort}
              options={[{ value: "recent", label: "Más recientes" }, { value: "name", label: "Nombre" }]}
            />
            <button onClick={() => void scan()} title="Volver a escanear" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg bg-surface-2/60">
              <RefreshCw size={14} className={scanning ? "animate-spin" : undefined} />
            </button>
          </div>

          {items.length ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-4">
              {items.map(({ item: it, copies }) => <ProjectCard key={it.path} item={it} copies={copies} root={roots.find((r) => it.path.startsWith(r))} onOpen={() => open(it.path)} />)}
            </div>
          ) : (
            <div className="grid h-[60%] place-items-center">
              <div className="flex max-w-sm flex-col items-center gap-3 text-center">
                <LogoMark size={40} />
                <div className="text-[15px] font-semibold">{roots.length ? (scanning ? "Buscando proyectos…" : "No hay proyectos de Godot aquí") : "Empieza añadiendo una carpeta"}</div>
                <div className="text-[12.5px] text-muted">Elige la carpeta donde guardáis los juegos o crea un proyecto nuevo.</div>
                <div className="mt-2 flex gap-2">
                  <button onClick={() => void addRootFromDialog()} className="h-8 rounded-md px-3 text-[12.5px] hover:bg-surface-2 bg-surface-2/60">Añadir carpeta</button>
                  <button onClick={() => setCreating(true)} className="h-8 rounded-md btn-primary px-3 text-[12.5px]">Nuevo proyecto</button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
      {creating && <NewProjectDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
