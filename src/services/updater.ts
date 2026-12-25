import { getVersion } from "@tauri-apps/api/app";
import { Channel, invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { isTauri } from "../lib/platform";
import { toast, useToasts } from "../stores/toastStore";
import { useDownloads, type Download } from "../features/installer/installer";

const API = "https://api.github.com/repos/powfuu/lemon-engine/releases/latest";

export function newer(latest: string, current: string) {
  const a = latest.replace(/^v/, "").split(".").map(Number);
  const b = current.split(".").map(Number);
  return (a[0] ?? 0) > (b[0] ?? 0) || ((a[0] ?? 0) === (b[0] ?? 0) && ((a[1] ?? 0) > (b[1] ?? 0) || ((a[1] ?? 0) === (b[1] ?? 0) && (a[2] ?? 0) > (b[2] ?? 0))));
}

interface UpdateState {
  current: string;
  latest: string | null;
  installing: boolean;
  install: () => Promise<void>;
}

export const useAppUpdate = create<UpdateState>()((set, get) => ({
  current: "",
  latest: null,
  installing: false,
  async install() {
    if (get().installing) return;
    set({ installing: true });
    // The download shows in the bottom panel: the "available" notice is no longer needed.
    const { toasts, dismiss } = useToasts.getState();
    toasts.filter((t) => t.title === toastTitle(get().latest ?? "")).forEach((t) => dismiss(t.id));
    const label = `Actualizando a ${get().latest ?? "la última versión"}`;
    try {
      // Stream progress into the downloads panel (same UX as installing Godot); the app quits at the end.
      const ch = new Channel<Download>();
      ch.onmessage = (d) => useDownloads.getState().set(d);
      await invoke("app_install_update", { label, onProgress: ch });
    } catch (e) {
      set({ installing: false });
      useDownloads.getState().set({ id: "update", label, phase: "error", received: 0, total: null, message: String(e) });
      toast({ kind: "error", title: "No se pudo actualizar", detail: String(e) });
    }
  },
}));

let told = "";

export async function checkForUpdates() {
  if (!isTauri) return;
  try {
    const current = await getVersion();
    useAppUpdate.setState({ current });
    const r = await fetch(API, { headers: { Accept: "application/vnd.github+json" } });
    if (!r.ok) return;
    const release = await r.json() as { tag_name?: string };
    const latest = release.tag_name?.replace(/^v/, "") ?? "";
    if (!latest || !newer(latest, current)) {
      useAppUpdate.setState({ latest: null });
      return;
    }
    useAppUpdate.setState({ latest });
    if (told === latest) return;
    told = latest;
    showUpdateToast(latest);
  } catch { /* Offline startup should remain silent. */ }
}

const toastTitle = (latest: string) => `Lemon Studio ${latest} disponible`;

/** "Update available" notice: hides by itself; clicking it starts the update. */
function showUpdateToast(latest: string) {
  toast({ kind: "info", title: toastTitle(latest), detail: "Pulsa aquí para actualizar.", duration: 10000, onClick: () => void useAppUpdate.getState().install() });
}
