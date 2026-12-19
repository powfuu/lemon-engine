import { open } from "@tauri-apps/plugin-dialog";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useSettings } from "../../stores/settingsStore";
import { gitService, repoService } from "../../services/git";
import { isStudio, scaffold } from "../../features/studio/studio";
import { withAuth } from "../../features/git/withAuth";
import { confirmDialog } from "../ui/ConfirmDialog";
import { toast } from "../../stores/toastStore";
import { isTauri } from "../../lib/platform";
import { Row } from "./rows";

const btn = "h-7 rounded-md px-2.5 text-[12px] bg-surface-2/60 text-fg hover:bg-surface-2 disabled:opacity-50";

const repoName = (url: string) => url.replace(/\/+$/, "").split(/[/:\\]/).pop()?.replace(/\.git$/, "") || "estudio";

export function StudioSection() {
  const path = useSettings((s) => s.studioPath);
  const set = useSettings((s) => s.set);
  const [status, setStatus] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!path || !isTauri) return setStatus("");
    let live = true;
    void (async () => {
      const studio = await isStudio(path);
      const git = await gitService.status(path).catch(() => null);
      if (live) setStatus(`${studio ? "Estudio listo" : "Falta lemon-studio.json"} · ${git ? `rama ${git.branch ?? "—"}` : "sin git"}`);
    })();
    return () => { live = false; };
  }, [path]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast({ kind: "error", title: "Error en el estudio", detail: String(e) });
    } finally {
      setBusy(false);
    }
  };
  const pick = async (title: string) => {
    const p = await open({ directory: true, multiple: false, title });
    return typeof p === "string" ? p : null;
  };
  const prepare = async (p: string) => {
    await scaffold(p);
    if (!(await gitService.status(p).catch(() => null))) await repoService.init(p);
    set("studioPath", p);
  };

  const choose = () => run(async () => {
    const p = await pick("Carpeta del estudio");
    if (!p) return;
    if (!(await isStudio(p)) && !(await confirmDialog({ title: "Preparar estudio", message: "¿Preparar esta carpeta como repositorio del estudio?", okLabel: "Preparar", danger: false }))) return;
    await prepare(p);
  });
  const clone = () => run(async () => {
    const dest = await pick("Carpeta de destino");
    if (!dest || !url.trim()) return;
    const target = `${dest.replace(/[\\/]+$/, "")}/${repoName(url.trim())}`;
    await withAuth(dest, () => repoService.clone(url.trim(), target));
    await prepare(target);
    setUrl("");
    toast({ kind: "success", title: "Estudio clonado" });
  });
  const create = () => run(async () => {
    const p = await pick("Carpeta para el nuevo estudio");
    if (!p) return;
    await repoService.init(p);
    await scaffold(p);
    await gitService.stage(p, ["."]);
    await gitService.commit(p, "Estudio inicial");
    set("studioPath", p);
    toast({ kind: "success", title: "Estudio creado" });
  });

  return (
    <>
      <Row label="Carpeta del estudio" hint={path ? `${path}${status ? ` — ${status}` : ""}` : "Repositorio git compartido con el equipo (secciones, agentes, tareas)."}>
        <div className="flex items-center gap-2">
          {busy && <Loader2 size={14} className="animate-spin text-muted" />}
          <button className={btn} disabled={busy} onClick={choose}>Elegir carpeta…</button>
          <button className={btn} disabled={busy} onClick={create}>Crear nuevo…</button>
        </div>
      </Row>
      <Row label="Clonar desde URL" hint="https, ssh o git@. Se clona dentro de la carpeta que elijas.">
        <div className="flex items-center gap-2">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="URL del repositorio"
            placeholder="https://github.com/equipo/estudio.git"
            className="h-7 w-64 rounded-md bg-bg px-2 font-mono text-[12px] text-fg placeholder:text-faint focus:outline-none focus:ring-1 focus:ring-fg-2"
          />
          <button className={btn} disabled={busy || !url.trim()} onClick={clone}>Clonar…</button>
        </div>
      </Row>
    </>
  );
}
