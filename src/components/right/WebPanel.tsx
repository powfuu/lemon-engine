import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { useGodot } from "../../features/godot/godotStore";
import { collectHtml, relInside, webBase } from "../../features/godot/urls";
import { fs } from "../../services/workspace";
import { isTauri, isWindows } from "../../lib/platform";
import { toast } from "../../stores/toastStore";
import { IconButton } from "../ui/IconButton";
import { Select } from "../ui/Select";
import { Empty } from "./GodotPanel";

export function WebPanel({ root }: { root: string | null }) {
  const file = useGodot((s) => (root ? s.webFile[root] : undefined));
  const token = useGodot((s) => s.webReloadToken);
  const setWebFile = useGodot((s) => s.setWebFile);
  const [files, setFiles] = useState<string[]>([]);
  const [src, setSrc] = useState<string>();

  useEffect(() => {
    if (!root || !isTauri) return;
    void fs.tree({ game: root, studio: null }, "", 2000).then((p) => setFiles(collectHtml(p)), () => setFiles([]));
  }, [root, token]);

  useEffect(() => {
    setSrc(undefined);
    if (!root || !file || !isTauri) return;
    void invoke<number>("web_root_register", { root }).then((idx) =>
      setSrc(`${webBase(isWindows)}p/${idx}/${encodeURI(file)}`),
    );
  }, [root, file]);

  if (!root) return <Empty text="Selecciona un proyecto para previsualizar HTML." />;

  const pick = async () => {
    const f = await open({ multiple: false, defaultPath: root, filters: [{ name: "HTML", extensions: ["html", "htm"] }] });
    if (typeof f !== "string") return;
    const rel = relInside(root, f);
    if (!rel) return toast({ kind: "error", title: "Elige un archivo dentro del proyecto" });
    setWebFile(root, rel);
  };

  return (
    <div data-resize-hold className="absolute inset-0 flex flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line-soft px-2">
        <Select ariaLabel="Archivo HTML" className="min-w-0 flex-1" value={file ?? ""} onChange={(v) => setWebFile(root, v)}
          options={[{ value: "", label: "Elige un HTML…" }, ...(file && !files.includes(file) ? [{ value: file, label: file }] : []), ...files.map((f) => ({ value: f, label: f }))]} />
        <IconButton icon={FolderOpen} label="Abrir HTML…" size="sm" onClick={() => void pick()} />
      </div>
      <div className="relative min-h-0 flex-1 bg-white">
        {src ? <iframe key={`${src}:${token}`} src={src} title="Web" className="h-full w-full border-0 bg-white" /> : (
          <div className="absolute inset-0 bg-bg"><Empty text="Abre un HTML del proyecto para ver propuestas con CSS en vivo." /></div>
        )}
      </div>
    </div>
  );
}
