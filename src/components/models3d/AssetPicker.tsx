import { ArrowLeft, Box, Loader2, Search, Upload } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { assetUrl } from "../../features/studio/assets";
import { projectSources } from "../../features/models3d/models3d";
import { cn } from "../../lib/cn";
import { REF_MODEL, type Source3D } from "../../features/models3d/spec";

const MAX = 120;

export function SourceThumb({ root, source, className }: { root: string; source: Source3D; className: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let on = true;
    setUrl("");
    if (source.thumb) void assetUrl(root, source.thumb).then((u) => { if (on) setUrl(u); }, () => undefined);
    return () => { on = false; };
  }, [root, source.thumb]);
  return (
    <span className={cn("flex items-center justify-center overflow-hidden rounded bg-surface text-faint", className)}>
      {url ? <img src={url} alt="" loading="lazy" decoding="async" className={cn("size-full", source.slug ? "object-cover object-left" : "object-contain")} /> : <span className="flex flex-col items-center gap-1 text-[10.5px] uppercase"><Box size={18} />{source.slug ? "3D" : source.path.split(".").pop()}</span>}
    </span>
  );
}

/** Project assets as thumbnails: to modify one (3D files, models of this tab and images) or to use an image as reference. */
export function AssetPicker({ root, only, views3d = false, onPick, onBack, onUpload }: { root: string; only: "base" | "reference"; /** Free references may also be 3D files. */ views3d?: boolean; onPick: (s: Source3D) => void; onBack: () => void; onUpload?: (f: File) => void }) {
  const [all, setAll] = useState<Source3D[]>();
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    let on = true;
    void projectSources(root).then((l) => { if (on) setAll(l); }, (e) => { if (on) setError(String(e)); });
    return () => { on = false; };
  }, [root]);
  const found = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (all ?? []).filter((s) => (only === "base" ? s.base : s.image || (views3d && REF_MODEL.test(s.path))) && (!t || `${s.label} ${s.path}`.toLowerCase().includes(t)));
  }, [all, q, only, views3d]);
  return (
    <div className="flex h-[min(520px,70vh)] flex-col gap-3 p-4">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} title="Volver" className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><ArrowLeft size={15} /></button>
        <label className="flex h-8 flex-1 items-center gap-2 rounded-md bg-bg px-2.5 text-faint focus-within:ring-1 focus-within:ring-accent/60"><Search size={13} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar en el proyecto" aria-label="Buscar assets" className="min-w-0 flex-1 bg-transparent text-[12.5px] text-fg outline-none placeholder:text-faint" />
        </label>
        {onUpload && (
          <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-surface-2 px-3 text-[12px] text-fg focus-within:ring-1 focus-within:ring-accent hover:bg-line"><Upload size={13} /> Del ordenador
            <input type="file" accept={`image/png,image/jpeg,image/webp${views3d ? ",.blend,.glb,.fbx,.obj" : ""}`} className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f); }} />
          </label>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error ? <p className="p-8 text-center text-[12.5px] text-error">{error}</p>
          : !all ? <Loader2 size={16} className="mx-auto mt-10 animate-spin text-accent" />
            : !found.length ? <p className="p-8 text-center text-[12.5px] text-muted">{q ? "Nada coincide con la búsqueda." : only === "base" ? "El proyecto aún no tiene modelos 3D ni imágenes." : "El proyecto aún no tiene imágenes PNG, JPG o WebP."}</p>
              : <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2">
                {found.slice(0, MAX).map((s) => (
                  <button key={s.path} type="button" onClick={() => onPick(s)} title={s.path} className="flex min-w-0 flex-col gap-1.5 rounded-md bg-bg p-1.5 text-left hover:bg-surface-2">
                    <SourceThumb root={root} source={s} className="h-24 w-full" />
                    <span className="w-full truncate text-[11.5px] text-fg-2">{s.label}</span>
                    <span className="-mt-1 w-full truncate text-[10.5px] text-faint">{s.slug ? "Modelo 3D de Lemon" : s.path}</span>
                  </button>
                ))}
              </div>}
        {found.length > MAX && <p className="py-3 text-center text-[11.5px] text-faint">Se muestran {MAX} de {found.length}. Busca por nombre para ver el resto.</p>}
      </div>
    </div>
  );
}
