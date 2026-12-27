import { useStudio } from "../../features/studio/studio";
import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { fs } from "../../services/workspace";
import { highlight } from "../../lib/syntax";
import { openFile } from "../../lib/openFile";
import { AnimationEditor } from "../studio/AnimationEditor";
import { SheetPlayer } from "../studio/SheetPlayer";
import { ImageViewer } from "./ImageViewer";
import { assetUrl } from "../../features/studio/assets";
import { mediaKind, mimeFor } from "../../features/studio/media";
import { RunButton, RunOutput, runnableScript } from "./ScriptRunner";

/** View picked per file, so switching tabs keeps it. Images open as "Imagen" by default. */
const pickedView = new Map<string, "image" | "anim">();

const BINARY = /\.(import|ttf|otf|zip|exe|dll|so|dylib|pck|res|scn|glb|fbx|blend|docx|xlsx|pptx)$/i;

/** Read-only preview of a project file: images (pixel-art friendly), audio, Markdown/code as text. */
export function FileViewer({ root, file }: { root: string; file: string }) {
  const tick = useStudio((s) => s.tick);
  const ext = file.split(".").pop()!.toLowerCase();
  const kind = mediaKind(file);
  const [state, setState] = useState<{ url?: string; text?: string; size?: string; error?: string }>({});
  const viewKey = `${root}::${file}`;
  const [view, setViewState] = useState<"image" | "anim">(() => pickedView.get(viewKey) ?? "image");
  const setView = (v: "image" | "anim") => { pickedView.set(viewKey, v); setViewState(v); };
  const [nat, setNat] = useState<{ w: number; h: number }>();
  useEffect(() => {
    setViewState(pickedView.get(viewKey) ?? "image");
    setNat(undefined);
  }, [viewKey]);
  useEffect(() => {
    const roots = { game: root, studio: null };
    const playable = kind === "image" || kind === "video" || kind === "audio" || ext === "pdf";
    // Load media through the project protocol, with the scoped file reader as a fallback.
    if (playable) {
      void assetUrl(root, file).catch(() => "").then(async (url) => url ||
        `data:${mimeFor(file)};base64,${await fs.readBase64(roots, file)}`
      ).then((url) => setState({ url }), (e) => setState({ error: String(e) }));
    }
    else if (BINARY.test(file)) setState({ error: "Archivo binario: ábrelo con su aplicación." });
    else fs.read(roots, file).then((r) => setState({ text: r.text }), (e) => setState({ error: String(e) }));
  }, [root, file, ext, kind, tick]);

  if (state.text && /type="SpriteFrames"/.test(state.text.slice(0, 20000)) && /\.(tres|tscn)$/.test(file)) return <AnimationEditor root={root} file={file} />;
  return (
    <div data-resize-hold className="absolute inset-0 flex flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-line-soft px-3 text-[11.5px] text-muted">
        <span className="selectable truncate">{file}</span>
        {nat && <span className="text-faint">{nat.w} × {nat.h} px</span>}
        <div className="flex-1" />
        {kind === "image" && state.url && (
          <div role="radiogroup" aria-label="Vista" className="flex rounded-md bg-bg p-0.5">
            {([["image", "Imagen"], ["anim", "Animación"]] as const).map(([v, l]) => (
              <button key={v} role="radio" aria-checked={view === v} onClick={() => setView(v)} className={view === v ? "rounded bg-surface-2 px-2 text-fg" : "rounded px-2 hover:text-fg"}>{l}</button>
            ))}
          </div>
        )}
        {runnableScript(file, state.text) && <RunButton root={root} file={file} text={state.text} />}
        <button onClick={() => void openFile(root, file)} title="Abrir con la app del sistema" className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-surface-2 hover:text-fg"><ExternalLink size={12} /> Abrir</button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-auto">
        {state.error ? (
          <div className="p-6 text-[12.5px] text-muted">{state.error}</div>
        ) : state.url && kind === "image" && view === "anim" ? (
          <SheetPlayer root={root} file={file} />
        ) : state.url && kind === "image" ? (
          <div className="absolute inset-0">
            <ImageViewer
              src={state.url}
              alt={file}
              onError={() => setState({ error: "No se pudo cargar la imagen. Puedes abrirla con la app del sistema." })}
              onSize={setNat}
            />
          </div>
        ) : state.url && kind === "video" ? (
          <div className="grid h-full place-items-center p-4"><video controls playsInline src={state.url} className="max-h-full max-w-full rounded-md" /></div>
        ) : state.url && ext === "pdf" ? (
          <iframe title={file} src={state.url} className="h-full w-full border-0 bg-white" />
        ) : state.url ? (
          <div className="grid h-full place-items-center"><audio controls src={state.url} /></div>
        ) : state.text !== undefined ? (
          <pre className="selectable px-4 py-3 font-mono text-[12px] leading-5" style={{ color: "var(--code-text)" }}>
            {state.text.split("\n").map((l, i) => (
              <div key={i} className="flex"><span className="mr-4 w-10 shrink-0 select-none text-right" style={{ color: "var(--code-gutter)" }}>{i + 1}</span><span className="whitespace-pre-wrap break-words">{highlight(l, ext)}</span></div>
            ))}
          </pre>
        ) : (
          <div className="p-6 text-[12.5px] text-faint">Cargando…</div>
        )}
      </div>
      {runnableScript(file, state.text) && <RunOutput root={root} file={file} />}
    </div>
  );
}
