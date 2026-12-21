import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "../lib/platform";
import { toast } from "../stores/toastStore";

const API = "https://api.github.com/repos/powfuu/lemon-engine/releases/latest";

function newer(latest: string, current: string) {
  const a = latest.replace(/^v/, "").split(".").map(Number);
  const b = current.split(".").map(Number);
  return (a[0] ?? 0) > (b[0] ?? 0) || ((a[0] ?? 0) === (b[0] ?? 0) && ((a[1] ?? 0) > (b[1] ?? 0) || ((a[1] ?? 0) === (b[1] ?? 0) && (a[2] ?? 0) > (b[2] ?? 0))));
}

export async function checkForUpdates() {
  if (!isTauri || sessionStorage.getItem("lemon-update-checked")) return;
  sessionStorage.setItem("lemon-update-checked", "1");
  try {
    const r = await fetch(API, { headers: { Accept: "application/vnd.github+json" } });
    if (!r.ok) return;
    const release = await r.json() as { tag_name?: string };
    if (!release.tag_name || !newer(release.tag_name, await getVersion())) return;
    toast({ kind: "info", title: `Lemon Studio ${release.tag_name} disponible`, detail: "Puedes descargarla desde Releases en GitHub." });
  } catch { /* Offline startup should remain silent. */ }
}
