/**
 * Intelligent Plus: the project's knowledge base (`<project>/.lemon/knowledge/`). The team adds
 * references (anime clips, other games, images, links, notes) and says what to take from each;
 * an agent studies every one and writes what it learned to `<id>/learned.md`. Those lessons go
 * to every agent on every turn (chat and Motor Drive AI), so they are applied constantly.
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

export interface KnowledgeItem {
  id: string;
  title: string;
  kind: KnowledgeKind;
  /** What to take from it (aspect ids). */
  aspects: string[];
  /** The team's words: what to copy, what to avoid. */
  notes: string;
  /** Files inside `<id>/` (keyframes, images, the clip itself when small). */
  files: string[];
  url?: string;
  enabled: boolean;
  createdAt: number;
  /** When the agent last studied it; its lessons are in `<id>/learned.md`. */
  learnedAt?: number;
  /** Worker conversation of the last study (its log). */
  studyThread?: string;
}

/** An item with its lessons loaded (from learned.md). */
export interface KnowledgeEntry extends KnowledgeItem { learned: string }

export const itemDir = (id: string) => `${KNOWLEDGE_DIR}/${id}`;
export const learnedPath = (id: string) => `${itemDir(id)}/learned.md`;

export const newKnowledgeId = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function parseItem(v: unknown): KnowledgeItem | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || !/^[a-z0-9]{3,40}$/i.test(o.id) || typeof o.title !== "string") return null;
  const kind = (["video", "image", "game", "link", "text"] as const).find((k) => k === o.kind) ?? "text";
  const known = new Set(ASPECTS.map((a) => a.id));
  return {
    id: o.id,
    title: o.title.slice(0, 120),
    kind,
    aspects: Array.isArray(o.aspects) ? o.aspects.filter((a): a is string => typeof a === "string" && known.has(a)) : [],
    notes: typeof o.notes === "string" ? o.notes : "",
    files: Array.isArray(o.files) ? o.files.filter((f): f is string => typeof f === "string" && /^[A-Za-z0-9._-]+$/.test(f)) : [],
    url: typeof o.url === "string" && /^https?:\/\//i.test(o.url) ? o.url : undefined,
    enabled: o.enabled !== false,
    createdAt: typeof o.createdAt === "number" ? o.createdAt : Date.now(),
    learnedAt: typeof o.learnedAt === "number" ? o.learnedAt : undefined,
    studyThread: typeof o.studyThread === "string" ? o.studyThread : undefined,
  };
}

const PER_ITEM = 2800;
const TOTAL = 14000;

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
    if (e.files.length) lines.push(`Material (míralo cuando trabajes en esto): ${e.files.slice(0, 12).map((f) => `\`${itemDir(e.id)}/${f}\``).join(", ")}${e.files.length > 12 ? "…" : ""}`);
    const learned = e.learned.trim();
    if (learned) {
      const room = Math.max(400, Math.min(PER_ITEM, TOTAL - used));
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
    "El equipo ha reunido estas referencias para potenciar el juego y ya se estudiaron. Aplícalas de forma constante y precisa en todo lo que hagas (arte, animación, movimiento, entornos, interfaz, lógica), sin que el usuario tenga que repetirlas. Si una petición choca con ellas, avisa antes de apartarte. Las reglas del proyecto mandan sobre estas referencias.",
    ...blocks,
  ].join("\n\n");
}

/** The prompt that makes an agent study one reference and write its lessons. */
export function studyPrompt(e: KnowledgeItem): string {
  const aspect = (id: string) => ASPECTS.find((a) => a.id === id)?.label ?? id;
  const files = e.files.map((f) => `- \`${itemDir(e.id)}/${f}\``).join("\n");
  return [
    `# Estudio de referencia (Intelligent Plus): «${e.title}»`,
    "Eres director de arte y diseñador de juegos sénior. El equipo quiere que esta referencia potencie su juego. Estúdiala a fondo y escribe lo aprendido para que cualquier agente lo aplique después sin verla.",
    e.aspects.length ? `Qué tomar de ella: ${e.aspects.map(aspect).join(", ")}.` : "Qué tomar de ella: todo lo que sea útil para el juego.",
    e.notes.trim() ? `Notas del equipo: ${e.notes.trim()}` : "",
    e.url ? `Fuente en internet: ${e.url} (ábrela y estúdiala; busca más material si hace falta).` : "",
    files ? `Material (ábrelo y míralo de verdad; los fotogramas de vídeo están en orden):\n${files}` : "",
    e.kind === "game" ? "Es un videojuego de referencia: investiga cómo se ve y cómo se juega (busca capturas, vídeos y análisis)." : "",
    "Mira también el juego actual (escenas, sprites, scripts relevantes) para que las lecciones encajen con lo que ya existe.",
    `Escribe el resultado en \`${learnedPath(e.id)}\` (Markdown, en español, máximo ~2500 caracteres). Sé concreto y accionable, nada genérico:`,
    "- Estilo: línea, paleta (con valores hex), sombreado, proporciones, nivel de detalle.",
    "- Animación: fotogramas clave, timing (en fotogramas a 12/24/60 fps), anticipación, impactos, squash & stretch, poses.",
    "- Movimiento y juego: velocidades, aceleraciones, saltos, ventanas de ataque, sensación de control.",
    "- Entornos, cámara, interfaz o sonido si aplica.",
    "- Cómo aplicarlo en ESTE proyecto (Godot): qué cambiar o respetar, con números.",
    "- Qué NO copiar (lo que no encaja con el juego).",
    "No modifiques el proyecto: solo escribe ese archivo. Termina con una frase resumiendo lo aprendido.",
  ].filter(Boolean).join("\n\n");
}

/** Grabs `count` evenly spaced frames of a video (and a contact sheet) as JPEG data URLs. */
export async function videoKeyframes(file: Blob, count = 12, maxW = 960): Promise<{ frames: string[]; sheet: string | null; duration: number }> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "auto";
    v.src = url;
    await new Promise<void>((ok, fail) => {
      v.onloadedmetadata = () => ok();
      v.onerror = () => fail(new Error("Este vídeo no se puede abrir (prueba con MP4 H.264 o WebM)"));
    });
    const duration = Number.isFinite(v.duration) ? v.duration : 0;
    const scale = Math.min(1, maxW / Math.max(1, v.videoWidth));
    const w = Math.max(2, Math.round(v.videoWidth * scale));
    const h = Math.max(2, Math.round(v.videoHeight * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d")!;
    const frames: string[] = [];
    const shots: HTMLCanvasElement[] = [];
    for (let i = 0; i < count; i++) {
      const t = duration > 0 ? (duration * (i + 0.5)) / count : 0;
      await new Promise<void>((ok) => {
        const done = () => { v.removeEventListener("seeked", done); ok(); };
        v.addEventListener("seeked", done);
        v.currentTime = t;
        window.setTimeout(done, 3000);
      });
      g.drawImage(v, 0, 0, w, h);
      frames.push(c.toDataURL("image/jpeg", 0.86));
      const s = document.createElement("canvas");
      s.width = w;
      s.height = h;
      s.getContext("2d")!.drawImage(c, 0, 0);
      shots.push(s);
    }
    // Contact sheet: 4 columns, for a quick look at the whole clip.
    let sheet: string | null = null;
    if (shots.length) {
      const cols = 4;
      const rows = Math.ceil(shots.length / cols);
      const tw = Math.round(w / 2);
      const th = Math.round(h / 2);
      const sc = document.createElement("canvas");
      sc.width = tw * cols;
      sc.height = th * rows;
      const sg = sc.getContext("2d")!;
      sg.fillStyle = "#000";
      sg.fillRect(0, 0, sc.width, sc.height);
      shots.forEach((s, i) => sg.drawImage(s, (i % cols) * tw, Math.floor(i / cols) * th, tw, th));
      sheet = sc.toDataURL("image/jpeg", 0.84);
    }
    return { frames, sheet, duration };
  } finally {
    URL.revokeObjectURL(url);
  }
}
