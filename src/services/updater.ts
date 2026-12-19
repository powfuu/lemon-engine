import { openUrl } from "@tauri-apps/plugin-opener";
import { isTauri } from "../lib/platform";
import { toast } from "../stores/toastStore";

const CURRENT = "0.1.0";
const API = "https://api.github.com/repos/powfuu/lemon-engine/releases/latest";

function newer(latest: string) {
  const a = latest.replace(/^v/, "").split(".").map(Number);
  const b = CURRENT.split(".").map(Number);
  return (a[0] ?? 0) > (b[0] ?? 0) || ((a[0] ?? 0) === (b[0] ?? 0) && ((a[1] ?? 0) > (b[1] ?? 0) || ((a[1] ?? 0) === (b[1] ?? 0) && (a[2] ?? 0) > (b[2] ?? 0))));
}

export async function checkForUpdates() {
  if (!isTauri || sessionStorage.getItem("lemon-update-checked")) return;
  sessionStorage.setItem("lemon-update-checked", "1");
  try {
    const r = await fetch(API, { headers: { Accept: "application/vnd.github+json" } });
    if (!r.ok) return;
    const release = await r.json() as { tag_name?: string; html_url?: string; name?: string };
    if (!release.tag_name || !newer(release.tag_name)) return;
    toast({ kind: "info", title: `Lemon Engine ${release.tag_name} disponible`, detail: "Abriendo la página de releases de GitHub para instalar la actualización." });
    if (release.html_url) await openUrl(release.html_url);
  } catch { /* Offline startup should remain silent. */ }
}
