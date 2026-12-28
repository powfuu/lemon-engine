/**
 * Intelligent Plus: the project's knowledge base (`<project>/.lemon/knowledge/`).
 *
 * A reference (an anime clip, gameplay of another game, a web page, images, notes) is INGESTED
 * for real: videos are downloaded and analysed frame by frame (one keyframe per scene, plus
 * bursts of consecutive frames at the action peaks so animation timing, smears and impact frames
 * can be studied), pages give their text and images. An agent then studies ALL that material in
 * batches and writes:
 *  - `learned.md`: a production style bible (numbers, palettes, timings, how to apply it here);
 *  - `refs.json`: the frames that best show the style. These are sent as reference images to
 *    every image generation (`lemon-image`) and attached to the agents' turns, so the art they make
 *    is drawn FROM the references, not from a text summary of them.
 * Every agent receives the bible on every turn (chat, sessions, Motor Drive AI).
 */

export const KNOWLEDGE_DIR = ".lemon/knowledge";
export const INDEX_PATH = `${KNOWLEDGE_DIR}/index.json`;

export type KnowledgeKind = "video" | "image" | "game" | "link" | "text";

export const ASPECTS: { id: string; label: string }[] = [
  { id: "style", label: "Estilo de arte" },
  { id: "animation", label: "Animaciones" },
  { id: "movement", label: "Movimiento y control" },
  { id: "combat", label: "Combate" },
  { id: "environment", label: "Entornos y niveles" },
  { id: "ui", label: "Interfaz" },
  { id: "camera", label: "Cámara y encuadre" },
  { id: "vfx", label: "Efectos (VFX)" },
  { id: "audio", label: "Sonido y música" },
  { id: "design", label: "Diseño de juego" },
];

/** What was actually extracted from the source (shown so the team sees what the AI got). */
export interface IngestStats {
  /** Seconds of video analysed. */
  duration?: number;
  scenes?: number;
  bursts?: number;
  pageImages?: number;
  pageText?: number;
  sourceTitle?: string;
}

export interface KnowledgeItem {
  id: string;
  title: string;
  kind: KnowledgeKind;
  /** What to take from it (aspect ids). */
  aspects: string[];
  /** The team's words: what to copy, what to avoid. */
  notes: string;
  /** Files inside `<id>/`: scene keyframes, animation bursts, contact sheet, page images, page.md. */
  files: string[];
  url?: string;
  enabled: boolean;
  createdAt: number;
  /** When the agent last studied it; its lessons are in `<id>/learned.md`. */
  learnedAt?: number;
  /** Worker conversation of the last study (its log). */
  studyThread?: string;
  /** Curated style frames (also in `<id>/refs.json`, read by `lemon-image`). */
  refs?: string[];
  stats?: IngestStats;
  /** Optional: the Motor Drive AI wave that brought this reference. */
  wave?: string;
}

/** An item with its lessons loaded (from learned.md). */
export interface KnowledgeEntry extends KnowledgeItem { learned: string }

export const itemDir = (id: string) => `${KNOWLEDGE_DIR}/${id}`;
export const learnedPath = (id: string) => `${itemDir(id)}/learned.md`;
export const notesPath = (id: string) => `${itemDir(id)}/study_notes.md`;
export const refsPath = (id: string) => `${itemDir(id)}/refs.json`;

export const newKnowledgeId = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const SAFE_FILE = /^[A-Za-z0-9._-]+$/;
export const isImageFile = (f: string) => /\.(png|jpe?g|webp|gif)$/i.test(f);

export function parseItem(v: unknown): KnowledgeItem | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || !/^[a-z0-9]{3,40}$/i.test(o.id) || typeof o.title !== "string") return null;
  const kind = (["video", "image", "game", "link", "text"] as const).find((k) => k === o.kind) ?? "text";
  const known = new Set(ASPECTS.map((a) => a.id));
  const files = Array.isArray(o.files) ? o.files.filter((f): f is string => typeof f === "string" && SAFE_FILE.test(f)) : [];
  const s = (o.stats && typeof o.stats === "object" ? o.stats : {}) as Record<string, unknown>;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
  return {
    id: o.id,
    title: o.title.slice(0, 160),
    kind,
    aspects: Array.isArray(o.aspects) ? o.aspects.filter((a): a is string => typeof a === "string" && known.has(a)) : [],
    notes: typeof o.notes === "string" ? o.notes : "",
    files,
    url: typeof o.url === "string" && /^https?:\/\//i.test(o.url) ? o.url : undefined,
    enabled: o.enabled !== false,
    createdAt: typeof o.createdAt === "number" ? o.createdAt : Date.now(),
    learnedAt: typeof o.learnedAt === "number" ? o.learnedAt : undefined,
    studyThread: typeof o.studyThread === "string" ? o.studyThread : undefined,
    refs: Array.isArray(o.refs) ? o.refs.filter((f): f is string => typeof f === "string" && files.includes(f)) : undefined,
    stats: { duration: num(s.duration), scenes: num(s.scenes), bursts: num(s.bursts), pageImages: num(s.pageImages), pageText: num(s.pageText), sourceTitle: typeof s.sourceTitle === "string" ? s.sourceTitle : undefined },
    wave: typeof o.wave === "string" ? o.wave : undefined,
  };
}

/** Links that are videos (downloaded and analysed) rather than pages (text + images). */
export function isVideoUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\.|^m\./, "");
    if (/\.(mp4|webm|mov|m4v|mkv)$/i.test(u.pathname)) return true;
    return /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|twitch\.tv|bilibili\.com|b23\.tv|tiktok\.com|x\.com|twitter\.com|streamable\.com|dailymotion\.com|nicovideo\.jp|reddit\.com|instagram\.com|facebook\.com|fb\.watch)$/i.test(h)
      && !/\/(channel|c|user|@[^/]+$)/.test(u.pathname);
  } catch {
    return false;
  }
}

const PER_ITEM = 5000;
const TOTAL = 18000;

/** The block every agent gets on every turn, right after the project rules. Empty when nothing is on. */
export function knowledgeBlock(entries: KnowledgeEntry[]): string {
  const on = entries.filter((e) => e.enabled);
  if (!on.length) return "";
  const aspect = (id: string) => ASPECTS.find((a) => a.id === id)?.label ?? id;
  let used = 0;
  const blocks: string[] = [];
  for (const e of on) {
    const head = `### ${e.title}${e.aspects.length ? ` — ${e.aspects.map(aspect).join(", ")}` : ""}`;
    const lines = [head];
    if (e.notes.trim()) lines.push(`Qué tomar (según el equipo): ${e.notes.trim()}`);
    if (e.url) lines.push(`Fuente: ${e.url}`);
    const refs = (e.refs ?? []).filter((f) => e.files.includes(f));
    if (refs.length) lines.push(`Imágenes de referencia de estilo (ábrelas y míralas ANTES de crear arte, animación o VFX; pásalas a tu generador de imágenes): ${refs.map((f) => `\`${itemDir(e.id)}/${f}\``).join(", ")}`);
    const bursts = e.files.filter((f) => f.startsWith("burst_"));
    if (bursts.length) lines.push(`Ráfagas de fotogramas consecutivos (timing de animación, smears, impactos): ${bursts.slice(0, 8).map((f) => `\`${itemDir(e.id)}/${f}\``).join(", ")}`);
    const learned = e.learned.trim();
    if (learned) {
      const room = Math.max(600, Math.min(PER_ITEM, TOTAL - used));
      lines.push(learned.length > room ? `${learned.slice(0, room)}…\n(Guía completa: \`${learnedPath(e.id)}\`)` : learned);
    } else {
      lines.push("(Aún sin estudiar: guíate por las notas y el material.)");
    }
    const block = lines.join("\n");
    used += block.length;
    blocks.push(block);
    if (used > TOTAL) break;
  }
  return [
    "# Conocimiento del proyecto (Intelligent Plus)",
    "El equipo ha reunido y estudiado estas referencias: son la dirección de arte, animación y juego que quiere. Aplícalas de forma constante y precisa en todo lo que hagas, sin que el usuario tenga que repetirlas.",
    "- Al crear o cambiar ARTE (sprites, fondos, suelos, vegetación, props, interfaz, VFX): abre primero las imágenes de referencia de estilo, genera con ellas como referencia visual (Codex: tu generador de imágenes integrado, adjuntando/mirando esas imágenes; o `\"$LEMON_TOOLS\" lemon-image`, que ya las envía solas) y compara el resultado con ellas antes de darlo por bueno. Si no se parece, rehazlo.",
    "- Al animar: usa el timing, los fotogramas clave, los smears y los impactos de las ráfagas y de la guía.",
    "- Si una petición choca con estas referencias, avisa antes de apartarte. Las reglas del proyecto y lo que pida el usuario en su mensaje mandan.",
    ...blocks,
  ].join("\n\n");
}

/** Image files of a reference, in study order: contact sheets, bursts, scenes, page images, the rest. */
export function studyOrder(files: string[]): string[] {
  const rank = (f: string) => (f.startsWith("sheet") ? 0 : f.startsWith("burst_") ? 1 : f.startsWith("scene_") ? 2 : f.startsWith("web_") ? 3 : 4);
  return files.filter(isImageFile).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export const BATCH = 10;

export function batches(files: string[], size = BATCH): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < files.length; i += size) out.push(files.slice(i, i + size));
  return out;
}

const aspectsLine = (e: KnowledgeItem) =>
  e.aspects.length ? e.aspects.map((id) => ASPECTS.find((a) => a.id === id)?.label ?? id).join(", ") : "todo lo útil para el juego";

function sourceLine(e: KnowledgeItem): string {
  const s = e.stats ?? {};
  const parts = [
    s.sourceTitle && `«${s.sourceTitle}»`,
    s.duration && `${Math.round(s.duration)} s de vídeo analizados`,
    s.scenes && `${s.scenes} escenas`,
    s.bursts && `${s.bursts} ráfagas de animación (16 fotogramas seguidos a 24 fps, en rejilla 4×4 numerada)`,
    s.pageImages && `${s.pageImages} imágenes de la página`,
    s.pageText && "texto de la página en page.md",
  ].filter(Boolean);
  return parts.length ? `Material extraído: ${parts.join(", ")}.` : "";
}

/** One batch of the material: the agent looks at these images and appends precise observations. */
export function batchPrompt(e: KnowledgeItem, batch: string[], i: number, n: number): string {
  return [
    `# Estudio de referencia (Intelligent Plus): «${e.title}» — lote ${i + 1} de ${n}`,
    i === 0 ? "Eres director de arte, animador clave y diseñador de juegos sénior. Vas a estudiar esta referencia A FONDO, lote a lote, para que el equipo pueda reproducir su calidad en su juego de Godot." : "Sigue con el estudio.",
    `Qué tomar: ${aspectsLine(e)}.`,
    e.notes.trim() ? `Notas del equipo: ${e.notes.trim()}` : "",
    e.url ? `Fuente: ${e.url}` : "",
    i === 0 ? sourceLine(e) : "",
    i === 0 && e.files.includes("page.md") ? `Lee también el texto de la página: \`${itemDir(e.id)}/page.md\`.` : "",
    `Las imágenes de este lote van adjuntas (y están en disco):\n${batch.map((f) => `- \`${itemDir(e.id)}/${f}\``).join("\n")}`,
    "Míralas de verdad, una a una (amplía con tu visor si hace falta). Las ráfagas `burst_*` son 16 fotogramas consecutivos a 24 fps numerados de izquierda a derecha y de arriba abajo: cuenta fotogramas de anticipación, impacto, sostén y recuperación, detecta smears, frames de impacto, cambios de cámara y deformaciones.",
    `Añade (no sobrescribas) tus observaciones a \`${notesPath(e.id)}\`: concretas y medibles, citando el archivo. Línea (grosor, color, variación), paleta (hex muestreados de las imágenes), sombreado (nº de tonos, dureza, rim light), proporciones, nivel de detalle, composición y profundidad de los fondos, materiales (suelo, roca, vegetación, cielo), VFX (forma, color, duración en fotogramas), timing de animación, cámara.`,
    "No modifiques el proyecto. Termina con una línea: «Lote N listo: <lo más importante que viste>».",
  ].filter(Boolean).join("\n\n");
}

/** Final pass: the bible and the curated reference frames. */
export function synthesisPrompt(e: KnowledgeItem, images: string[]): string {
  return [
    `# Estudio de referencia (Intelligent Plus): «${e.title}» — síntesis final`,
    `Con todas tus observaciones (\`${notesPath(e.id)}\`) y mirando el juego actual (escenas, sprites, fondos, scripts de animación y VFX relevantes), escribe la GUÍA DE PRODUCCIÓN en \`${learnedPath(e.id)}\` (Markdown, español, 3000–6000 caracteres). Debe permitir a otro agente reproducir esta calidad SIN ver la referencia. Nada genérico: todo con valores.`,
    "Secciones obligatorias (omite solo las que no apliquen a lo pedido):",
    "1. **Esencia en 3 frases**: qué hace que se vea/sienta así.",
    "2. **Línea y forma**: grosor relativo, color de línea, variación, siluetas.",
    "3. **Color y luz**: paleta principal (6–12 hex con su uso), sombras (nº de tonos, tinte), luces, rim light, atmósfera.",
    "4. **Entornos**: capas de fondo, perspectiva, densidad de detalle por capa, suelos, vegetación, rocas, cielo; cómo separan al personaje del fondo.",
    "5. **Personajes**: proporciones, cabeza/cuerpo, rasgos, materiales.",
    "6. **Animación**: timing por acción en fotogramas a 24 y 60 fps (anticipación/impacto/sostén/recuperación), smears, frames de impacto, squash & stretch, hit-stop.",
    "7. **VFX y cámara**: formas, colores, duración, shake, zoom.",
    "8. **Cómo aplicarlo en ESTE proyecto (Godot)**: qué archivos/escenas/sistemas cambiar y cómo, con números; qué conservar.",
    "9. **Prompt base para generar arte**: un párrafo listo para pegar en un generador de imágenes que describa este estilo con precisión.",
    "10. **Qué NO copiar**.",
    `Después elige las 4–8 imágenes que MEJOR muestran el estilo visual (las más nítidas y representativas; prioriza escenas sobre ráfagas para estilo de arte) y escribe su lista en \`${refsPath(e.id)}\` como JSON, solo nombres de archivo, p. ej. ["scene_03.jpg","web_02.jpg"]. Disponibles: ${images.join(", ")}.`,
    "No modifiques el proyecto: solo esos dos archivos. Termina con un resumen de 2 frases de lo aprendido.",
  ].join("\n\n");
}

/** Single pass for references without images (a game name, a link that gave nothing, notes). */
export function textStudyPrompt(e: KnowledgeItem): string {
  return [
    `# Estudio de referencia (Intelligent Plus): «${e.title}»`,
    "Eres director de arte y diseñador de juegos sénior. Esta referencia no trae imágenes: INVESTIGA en internet (búsqueda web) para verla de verdad: capturas, artbooks, vídeos, análisis. Descarga a la carpeta de la referencia las 6–12 imágenes más representativas que encuentres (con curl/Invoke-WebRequest) y míralas.",
    `Carpeta: \`${itemDir(e.id)}/\``,
    `Qué tomar: ${aspectsLine(e)}.`,
    e.notes.trim() ? `Notas del equipo: ${e.notes.trim()}` : "",
    e.url ? `Fuente: ${e.url}` : "",
    e.kind === "game" ? "Es un videojuego: estudia cómo se ve (arte, entornos, VFX) y cómo se juega (movimiento, combate, cámara)." : "",
    `Escribe la guía de producción en \`${learnedPath(e.id)}\` (3000–6000 caracteres, con valores concretos: paletas hex, timings en fotogramas, proporciones, cómo aplicarlo en este proyecto de Godot, un prompt base para generar arte en este estilo y qué NO copiar), y en \`${refsPath(e.id)}\` la lista JSON de las imágenes que descargaste que mejor muestran el estilo.`,
    "No modifiques el proyecto: solo la carpeta de la referencia. Termina con un resumen de 2 frases.",
  ].filter(Boolean).join("\n\n");
}

/** A visible proof that the knowledge works: the current game redrawn in the learned style. */
export function styleTestPrompt(e: KnowledgeItem): string {
  const refs = (e.refs ?? []).map((f) => `\`${itemDir(e.id)}/${f}\``).join(", ");
  return [
    `# Prueba visual de «${e.title}»`,
    "Demuestra al equipo que lo aprendido sirve. En la carpeta de resultado ($LEMON_PREVIEW):",
    "1. Captura UNA imagen del juego actual en una zona representativa (Movie Maker de Godot con un script de vista previa, unos pocos fotogramas, sin --headless). Guárdala como `antes.png`.",
    `2. Abre las referencias de estilo (${refs || "las imágenes de la carpeta de la referencia"}) y la guía \`${learnedPath(e.id)}\`.`,
    "3. Genera `despues.png`: la MISMA escena redibujada en el estilo de las referencias, conservando composición y elementos jugables. Usa tu generador de imágenes integrado con esas imágenes como referencia, o `\"$LEMON_TOOLS\" lemon-image --edit antes.png --prompt \"…\" --out despues.png` (añade las referencias solo).",
    "4. Mira el resultado y compáralo con las referencias; si no se parece, ajusta el prompt y repite (máximo 3 intentos).",
    "No modifiques el proyecto. Termina explicando en 3 líneas qué cambia entre antes y después.",
  ].join("\n\n");
}

export interface VideoAnalysis {
  /** name → JPEG data URL */
  files: { name: string; data: string }[];
  duration: number;
  scenes: number;
  bursts: number;
}

const seek = (v: HTMLVideoElement, t: number) =>
  new Promise<void>((ok) => {
    let done = false;
    const fin = () => { if (done) return; done = true; v.removeEventListener("seeked", fin); ok(); };
    v.addEventListener("seeked", fin);
    v.currentTime = Math.max(0, Math.min(t, Math.max(0, v.duration - 0.05)));
    window.setTimeout(fin, 4000);
  });

/**
 * Real analysis of a clip in the webview:
 * 1. scans it at low resolution to find scene cuts and motion peaks;
 * 2. one sharp keyframe per scene (up to 36, 1280 px wide);
 * 3. at the strongest action peaks (up to 8), 16 consecutive frames at 24 fps laid out in a numbered 4×4 grid;
 * 4. a contact sheet of the whole clip.
 */
export async function analyzeVideo(file: Blob, onStep: (s: string) => void): Promise<VideoAnalysis> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "auto";
    v.playsInline = true;
    v.src = url;
    await new Promise<void>((ok, fail) => {
      v.onloadeddata = () => ok();
      v.onerror = () => fail(new Error("Este vídeo no se puede decodificar aquí (prueba con MP4 H.264)"));
    });
    const duration = Number.isFinite(v.duration) ? v.duration : 0;
    if (duration <= 0 || !v.videoWidth) throw new Error("El vídeo no tiene duración o imagen legible");
    const W = Math.min(1280, v.videoWidth);
    const H = Math.round((v.videoHeight * W) / v.videoWidth);
    const big = Object.assign(document.createElement("canvas"), { width: W, height: H });
    const bg = big.getContext("2d")!;
    const tiny = Object.assign(document.createElement("canvas"), { width: 64, height: 36 });
    const tg = tiny.getContext("2d", { willReadFrequently: true })!;

    // 1. Scan.
    const samples = Math.min(480, Math.max(60, Math.round(duration * 2)));
    const step = duration / samples;
    const times: number[] = [];
    const diffs: number[] = [];
    let prev: Uint8ClampedArray | null = null;
    for (let i = 0; i < samples; i++) {
      const t = (i + 0.5) * step;
      await seek(v, t);
      tg.drawImage(v, 0, 0, 64, 36);
      const px = tg.getImageData(0, 0, 64, 36).data;
      let d = 0;
      if (prev) for (let k = 0; k < px.length; k += 4) d += Math.abs(px[k]! - prev[k]!) + Math.abs(px[k + 1]! - prev[k + 1]!) + Math.abs(px[k + 2]! - prev[k + 2]!);
      times.push(t);
      diffs.push(prev ? d / (64 * 36 * 3) : 0);
      prev = new Uint8ClampedArray(px);
      if (i % 40 === 0) onStep(`Analizando el vídeo: ${Math.round((i / samples) * 100)} %`);
    }
    const mean = diffs.reduce((a, b) => a + b, 0) / diffs.length;
    const sd = Math.sqrt(diffs.reduce((a, b) => a + (b - mean) ** 2, 0) / diffs.length);
    const cutAt = Math.max(28, mean + 2.5 * sd);
    const cuts = [0, ...times.filter((_, i) => diffs[i]! > cutAt), duration];
    const scenes: [number, number][] = [];
    for (let i = 0; i < cuts.length - 1; i++) if (cuts[i + 1]! - cuts[i]! > 0.4) scenes.push([cuts[i]!, cuts[i + 1]!]);
    // Too many scenes: keep them spread over the clip.
    const pickScenes = scenes.length > 36 ? Array.from({ length: 36 }, (_, i) => scenes[Math.floor((i * scenes.length) / 36)]!) : scenes;
    // Motion peaks: high change that is not a cut, at least 3 s apart.
    const motion = times.map((t, i) => ({ t, d: diffs[i]! > cutAt ? 0 : diffs[i]! })).sort((a, b) => b.d - a.d);
    const peaks: number[] = [];
    for (const m of motion) {
      if (peaks.length >= 8 || m.d <= mean) break;
      // The burst spans [t-0.3, t+0.37]: keep it inside one shot.
      if (peaks.every((p) => Math.abs(p - m.t) > 3) && cuts.every((c) => c < m.t - 0.8 || c > m.t + 0.9)) peaks.push(m.t);
    }
    peaks.sort((a, b) => a - b);

    const files: { name: string; data: string }[] = [];
    const pad = (n: number) => String(n).padStart(2, "0");
    // 2. Scene keyframes.
    for (const [i, [a, b]] of pickScenes.entries()) {
      await seek(v, (a + b) / 2);
      bg.drawImage(v, 0, 0, W, H);
      files.push({ name: `scene_${pad(i + 1)}.jpg`, data: big.toDataURL("image/jpeg", 0.9) });
      if (i % 6 === 0) onStep(`Extrayendo escenas: ${i + 1}/${pickScenes.length}`);
    }
    // 3. Animation bursts.
    const cw = 480;
    const ch = Math.round((H * cw) / W);
    const grid = Object.assign(document.createElement("canvas"), { width: cw * 4, height: ch * 4 });
    const gg = grid.getContext("2d")!;
    for (const [bi, p] of peaks.entries()) {
      onStep(`Extrayendo ráfagas de animación: ${bi + 1}/${peaks.length}`);
      gg.fillStyle = "#000";
      gg.fillRect(0, 0, grid.width, grid.height);
      const start = Math.max(0, p - 0.3);
      for (let f = 0; f < 16; f++) {
        await seek(v, start + f / 24);
        gg.drawImage(v, (f % 4) * cw, Math.floor(f / 4) * ch, cw, ch);
        gg.fillStyle = "rgba(0,0,0,.65)";
        gg.fillRect((f % 4) * cw, Math.floor(f / 4) * ch, 34, 22);
        gg.fillStyle = "#fff";
        gg.font = "bold 15px sans-serif";
        gg.fillText(String(f + 1), (f % 4) * cw + 7, Math.floor(f / 4) * ch + 16);
      }
      files.push({ name: `burst_${pad(bi + 1)}_t${Math.round(start)}s.jpg`, data: grid.toDataURL("image/jpeg", 0.86) });
    }
    // 4. Contact sheet.
    const n = 24;
    const tw = 320;
    const th = Math.round((H * tw) / W);
    const sheet = Object.assign(document.createElement("canvas"), { width: tw * 6, height: th * 4 });
    const sg = sheet.getContext("2d")!;
    for (let i = 0; i < n; i++) {
      await seek(v, (duration * (i + 0.5)) / n);
      sg.drawImage(v, (i % 6) * tw, Math.floor(i / 6) * th, tw, th);
    }
    files.unshift({ name: "sheet.jpg", data: sheet.toDataURL("image/jpeg", 0.84) });
    return { files, duration, scenes: pickScenes.length, bursts: peaks.length };
  } finally {
    URL.revokeObjectURL(url);
  }
}
