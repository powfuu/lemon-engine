import { Channel, invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { useSettings } from "../../stores/settingsStore";
import { toast } from "../../stores/toastStore";
import { isTauri } from "../../lib/platform";

export interface Download {
  id: string;
  label: string;
  phase: "download" | "verify" | "extract" | "done" | "error";
  received: number;
  total: number | null;
  message?: string | null;
}

interface DownloadsState {
  items: Download[];
  open: boolean;
  installing: boolean;
  set: (d: Download) => void;
  setOpen: (open: boolean) => void;
  clearDone: () => void;
}

export const useDownloads = create<DownloadsState>()((set) => ({
  items: [],
  open: true,
  installing: false,
  set: (d) => set((s) => ({ open: true, items: s.items.some((x) => x.id === d.id) ? s.items.map((x) => (x.id === d.id ? d : x)) : [...s.items, d] })),
  setOpen: (open) => set({ open }),
  clearDone: () => set((s) => ({ items: s.items.filter((x) => x.phase !== "done" && x.phase !== "error") })),
}));

let running: Promise<string> | null = null;

/** Godot path to use; installs the editor and export templates when missing (shared by every caller). */
/** The Godot found last, for this session: detecting it again on every Play ran `godot --version`
 *  (and `where` on Windows, a login shell on Mac) before each start. Cleared when a start fails. */
let known: { configured: string; path: string } | null = null;
export const forgetGodot = () => { known = null; };

export function ensureGodot(): Promise<string> {
  if (!isTauri) return Promise.reject(new Error("Solo en la app de escritorio"));
  const current = useSettings.getState().godotPath.trim();
  if (known && known.configured === current) return Promise.resolve(known.path);
  return (running ??= (async () => {
    const configured = useSettings.getState().godotPath.trim();
    try {
      const g = await invoke<{ path: string; version: string }>("godot_detect", { configured });
      // Any Godot 4 with templates is fine. Forcing exactly 4.6.3 reinstalled on every Play.
      if (g.version.startsWith("4.") && await templatesOk()) {
        known = { configured, path: g.path };
        return g.path;
      }
    } catch {
      /* missing: install below */
    }
    useDownloads.setState({ installing: true, open: true });
    const ch = new Channel<Download>();
    ch.onmessage = (d) => useDownloads.getState().set(d);
    try {
      const g = await invoke<{ path: string; version: string }>("godot_install", { onProgress: ch });
      useSettings.getState().set("godotPath", g.path);
      window.setTimeout(() => useDownloads.getState().clearDone(), 2500);
      toast({ kind: "success", title: `Godot ${g.version} listo`, detail: "Instalado y configurado automáticamente." });
      return g.path;
    } catch (e) {
      useDownloads.getState().set({ id: "error", label: "Instalación de Godot", phase: "error", received: 0, total: null, message: String(e) });
      throw e;
    } finally {
      useDownloads.setState({ installing: false });
    }
  })().finally(() => { running = null; }));
}

export interface BlenderInfo { path: string; version: string }
/** Blender for the 3D tab: "checking" until it is found or installed. */
export const useBlender = create<{ info: BlenderInfo | null; state: "checking" | "installing" | "ready" | "error"; error: string }>()(() => ({ info: null, state: "checking", error: "" }));

let blenderRun: Promise<BlenderInfo> | null = null;

/** Finds Blender or downloads the official one (same panel as Godot). Shared by every caller. */
export function ensureBlender(): Promise<BlenderInfo> {
  if (!isTauri) return Promise.reject(new Error("Solo en la app de escritorio"));
  const { info } = useBlender.getState();
  if (info) return Promise.resolve(info);
  return (blenderRun ??= (async () => {
    useBlender.setState({ state: "checking", error: "" });
    try {
      let found = await invoke<BlenderInfo | null>("blender_detect");
      if (!found) {
        useBlender.setState({ state: "installing" });
        useDownloads.setState({ installing: true, open: true });
        const ch = new Channel<Download>();
        ch.onmessage = (d) => useDownloads.getState().set(d);
        found = await invoke<BlenderInfo>("blender_install", { onProgress: ch });
        window.setTimeout(() => useDownloads.getState().clearDone(), 2500);
        toast({ kind: "success", title: `Blender ${found.version} listo`, detail: "Ya puedes crear modelos en la pestaña 3D." });
      }
      useBlender.setState({ info: found, state: "ready" });
      return found;
    } catch (e) {
      const installing = useBlender.getState().state === "installing";
      useBlender.setState({ state: "error", error: String(e) });
      if (installing) useDownloads.getState().set({ id: "blender-error", label: "Instalación de Blender", phase: "error", received: 0, total: null, message: String(e) });
      throw e;
    } finally {
      useDownloads.setState({ installing: false });
    }
  })().finally(() => { blenderRun = null; }));
}

/** Templates are installed by godot_install too; it is a no-op when everything is present. */
async function templatesOk(): Promise<boolean> {
  return invoke<boolean>("godot_templates_ok");
}

export interface EodStatus { node: boolean; ready: boolean; dir: string }

/** Installs the EOD-MFU animation engine's native deps in the background. Never throws: if Node is
 *  missing or the install fails, the engine feature stays unavailable and the rest of the app works. */
export async function ensureEodEngine(): Promise<EodStatus | null> {
  try {
    const st = await invoke<EodStatus>("eod_status");
    if (st.ready || !st.node) return st; // already installed, or no Node to install with
    return await invoke<EodStatus>("eod_install");
  } catch {
    return null;
  }
}
