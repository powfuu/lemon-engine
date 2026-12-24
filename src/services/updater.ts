import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { isTauri } from "../lib/platform";
import { toast } from "../stores/toastStore";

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
    try {
      // Let the full-screen "Actualizando…" overlay paint and be seen before the app quits.
      await new Promise((r) => setTimeout(r, 650));
      await invoke("app_install_update");
    } catch (e) {
      set({ installing: false });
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
    toast({ kind: "info", title: `Lemon Studio ${latest} disponible`, detail: "Pulsa aquí para actualizar.", sticky: true, onClick: () => void useAppUpdate.getState().install() });
  } catch { /* Offline startup should remain silent. */ }
}
