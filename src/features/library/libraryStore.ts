import { create } from "zustand";
import { persist } from "zustand/middleware";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { library, type LibraryItem } from "../../services/library";
import { repoService } from "../../services/git";
import { persistOptions } from "../../stores/persist";
import { toast } from "../../stores/toastStore";
import { addRoot, hideCopies, sortLibrary, type LibrarySort } from "./sort";

interface LibraryState {
  roots: string[];
  sort: LibrarySort;
  /** path → last time opened in the app (ms). */
  opened: Record<string, number>;
  /** Project open in the editor; null = Library screen. */
  current: string | null;
  items: LibraryItem[];
  scanning: boolean;
  scan: () => Promise<void>;
  addRootFromDialog: () => Promise<void>;
  removeRoot: (root: string) => void;
  setSort: (sort: LibrarySort) => void;
  open: (path: string) => void;
  close: () => void;
  createProject: (name: string) => Promise<void>;
}

export const useLibrary = create<LibraryState>()(
  persist(
    (set, get) => ({
      roots: [],
      sort: "recent",
      opened: {},
      current: null,
      items: [],
      scanning: false,
      scan: async () => {
        const { roots } = get();
        if (!roots.length) { set({ items: [] }); return; }
        set({ scanning: true });
        try {
          set({ items: await library.scan(roots) });
        } catch (e) {
          toast({ kind: "error", title: "No se pudo escanear la biblioteca", detail: String(e) });
        } finally {
          set({ scanning: false });
        }
      },
      addRootFromDialog: async () => {
        const dir = await openDialog({ directory: true, title: "Carpeta donde buscar proyectos Godot" });
        if (typeof dir !== "string") return;
        set({ roots: addRoot(get().roots, dir) });
        await get().scan();
      },
      removeRoot: (root) => {
        set((s) => ({ roots: s.roots.filter((r) => r !== root) }));
        void get().scan();
      },
      setSort: (sort) => set({ sort }),
      open: (path) => set((s) => ({ current: path, opened: { ...s.opened, [path]: Date.now() } })),
      close: () => {
        set({ current: null });
        void get().scan();
      },
      createProject: async (name) => {
        const parent = get().roots[0] ?? (await openDialog({ directory: true, title: "Carpeta donde crear el proyecto" }));
        if (typeof parent !== "string") return;
        try {
          const path = await library.create(parent, name);
          await repoService.init(path).catch(() => toast({ kind: "info", title: "Proyecto creado sin git" }));
          if (!get().roots.length) set({ roots: [parent] });
          await get().scan();
          get().open(path);
        } catch (e) {
          toast({ kind: "error", title: "No se pudo crear el proyecto", detail: String(e) });
        }
      },
    }),
    { ...persistOptions, name: "lemon.library", partialize: ({ roots, sort, opened, current }) => ({ roots, sort, opened, current }) },
  ),
);

/** Sorted items for the Library grid, one card per project name (copies counted). */
export const useSortedLibrary = () => {
  const { items, sort, opened } = useLibrary();
  return hideCopies(sortLibrary(items, sort, opened));
};

/** Display name of the open project (from the last scan), else its folder name. */
export function projectName(path: string | null): string {
  if (!path) return "";
  return useLibrary.getState().items.find((i) => i.path === path)?.name ?? path.split(/[\\/]/).pop() ?? path;
}
