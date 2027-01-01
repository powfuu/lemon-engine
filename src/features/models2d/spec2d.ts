/** 2D character tab. Every character/enemy gets the SAME folder layout as Desktop/MFU, trimmed:
 *    personajes2d/{slug}/
 *      personaje.json        – the per-character spec (shape of MFU-EOD.json)
 *      individuales/         – one PNG per angle (pose-000.png … pose-180.png)
 *      laminas/              – assembled spritesheets (apose-9x1.png, apose-3x3.png)
 *      refs/                 – reference images the user applies (optional)
 *  The preset lives in src-tauri/resources/lemon2d/mfu-preset.json; MFU below mirrors its shape. */

/** The fixed pattern (sequence of frames) every character is generated and assembled with. */
export interface Pattern {
  /** Body turnaround angles, in order, front → back. */
  readonly angles: readonly number[];
  /** Pixel size of one body cell [w, h]. */
  readonly cell: readonly [number, number];
  /** Pivot inside a cell (feet/ground), in px. */
  readonly pivot: readonly [number, number];
  /** Drawn character height in px (scale consistency). */
  readonly height: number;
  /** Spritesheet layouts, "cols x rows". */
  readonly sheets: readonly string[];
  /** Skin ramp and ink line, shared by every character. */
  readonly skin: readonly string[];
  readonly line: string;
}

/** The MFU "Echoes of Dawn" pattern, preconfigured: 9 views 0°→180° every 22.5°, A-Pose. */
export const MFU: Pattern = {
  angles: [0, 22.5, 45, 67.5, 90, 112.5, 135, 157.5, 180],
  cell: [960, 1832],
  pivot: [480, 1807],
  height: 1630,
  sheets: ["9x1", "3x3"],
  skin: ["#FAEBD4", "#E2B7A0", "#CC947A"],
  line: "#1D0304",
};

/** `0` → `pose-000`, `22.5` → `pose-022-5` (no extension). */
function poseStem(grados: number): string {
  const whole = Math.trunc(grados).toString().padStart(3, "0");
  const frac = Math.round((grados % 1) * 10);
  return `pose-${whole}${frac ? `-${frac}` : ""}`;
}
/** New sprites are WEBP (the studio encodes them). */
export const poseFile = (grados: number) => `${poseStem(grados)}.webp`;

/** Whether an angle exists, reading new WEBP and legacy PNG. */
export const poseExists = (files: readonly string[], g: number) =>
  files.includes(`individuales/${poseStem(g)}.webp`) || files.includes(`individuales/${poseStem(g)}.png`);

/** The angle's file name that actually exists (WEBP preferred, PNG legacy), or the WEBP default. */
export function poseName(files: readonly string[], g: number): string {
  const s = poseStem(g);
  return files.includes(`individuales/${s}.webp`) ? `${s}.webp` : files.includes(`individuales/${s}.png`) ? `${s}.png` : `${s}.webp`;
}

export const angleLabel = (grados: number) => `${grados}°`;

export interface Char2D { slug: string; name: string; built: number; source: number; files: string[]; refs: string[]; placed: boolean }

export const charDir = (slug: string) => `personajes2d/${slug}`;
export const outDir = (slug: string) => `.lemon/2d/${slug}`;
export const posesDir = (slug: string) => `${charDir(slug)}/individuales`;
export const sheetsDir = (slug: string) => `${charDir(slug)}/laminas`;
export const refsDir = (slug: string) => `${charDir(slug)}/refs`;
export const specFile = (slug: string) => `${charDir(slug)}/personaje.json`;
export const sheetFile = (layout: string) => `apose-${layout}.webp`;

// Animations (run, attack, …): a named sequence of frames under animaciones/<anim>/.
export const animsDir = (slug: string) => `${charDir(slug)}/animaciones`;
export const animDir = (slug: string, anim: string) => `${animsDir(slug)}/${anim}`;
export const animFrame = (i: number) => `frame-${String(i).padStart(3, "0")}.webp`;
export const animSlug = charSlug;

/** Animation folder names a character already has, from its file list. */
export function listAnims(files: readonly string[]): string[] {
  const set = new Set<string>();
  for (const f of files) { const m = f.match(/^animaciones\/([^/]+)\//); if (m?.[1]) set.add(m[1]); }
  return [...set].sort();
}

/** The front 0° view was provided by the user (kept as the original the rest must match). */
export const hasOriginal = (files: readonly string[]) => files.includes("individuales/.original");
export const ORIGINAL_ANGLE = 0;

/** Frame paths of one animation, in order. */
export function animFrames(slug: string, files: readonly string[], anim: string): string[] {
  return files.filter((f) => f.startsWith(`animaciones/${anim}/`) && /frame-\d+\.(webp|png)$/.test(f)).sort().map((f) => `${charDir(slug)}/${f}`);
}

/** The per-character personaje.json, same shape as MFU-EOD.json (trimmed). */
export function spec(name: string, p: Pattern = MFU): unknown {
  return {
    personaje: name,
    piel: p.skin,
    linea: p.line,
    orden: "Por filas, de izquierda a derecha y de arriba abajo",
    vistas: {
      celda_px: p.cell,
      pivote_px: p.pivot,
      altura_px: p.height,
      variantes: p.sheets,
      archivos: p.angles.map((g) => ({ grados: g, imagen: `individuales/${poseFile(g)}` })),
      laminas: Object.fromEntries(p.sheets.map((s) => [s, `laminas/${sheetFile(s)}`])),
    },
  };
}

const IMAGE = /\.(png|jpe?g|webp)$/i;

/** Folder name for a character: valid for the CLI, Godot and every OS; never one already taken. */
export function charSlug(name: string, taken: readonly string[] = []): string {
  const base = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "personaje";
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** The sources changed after the last sheet build. */
export const isStale = (c: Pick<Char2D, "source" | "built">) => c.source > c.built;

/** Something to start from: an image in the project, or another 2D character. */
export interface Source2D { path: string; label: string; slug?: string; thumb?: string; image: boolean }

/** Project images and 2D characters offered in the pickers: characters first, then loose images. */
export function sources(files: readonly string[], chars: readonly Pick<Char2D, "slug" | "files">[]): Source2D[] {
  const own = new Set(chars.map((c) => c.slug));
  const label = (f: string) => f.split("/").pop()!.replace(/\.[^.]+$/, "");
  const rest = files.filter((f) => !f.startsWith("personajes2d/") && !(f.startsWith("assets/sprites/") && own.has(f.split("/")[2] ?? "")) && IMAGE.test(f));
  return [
    ...chars.map((c) => { const thumb = c.files.find((f) => /individuales\/pose-000\.(webp|png)$/.test(f)); return { path: thumb ?? charDir(c.slug), label: c.slug, slug: c.slug, thumb, image: !!thumb }; }),
    ...rest.map((f) => ({ path: f, label: label(f), thumb: f, image: true })),
  ];
}

/** The pattern, written for the generating agent so every character matches. */
function patternBrief(p: Pattern): string {
  return [
    `PATRÓN FIJO (obligatorio, idéntico para todos los personajes y enemigos):`,
    `- Vistas del cuerpo: ${p.angles.length} ángulos en A-Pose, en este orden exacto: ${p.angles.map((g) => `${g}°`).join(", ")} (giro de frente a espalda).`,
    `- Cada vista centrada, fondo transparente, misma altura de dibujo y mismos pies/pivote, para que la hoja no "salte" entre fotogramas.`,
    `- Paleta de piel: ${p.skin.join(", ")}. Línea/tinta: ${p.line}. Mantén estos colores y el mismo estilo de línea en TODOS los ángulos.`,
    `- Es EL MISMO personaje en cada vista: idéntico rostro, pelo, ropa, proporciones y colores; solo cambia la orientación. Nunca hagas variantes ni personajes distintos.`,
  ].join("\n");
}

const QUALITY = "Calidad: línea limpia y cerrada, sombreado por celdas con la rampa de piel, silueta legible, manos y rostro cuidados. Coherencia total entre ángulos: si el 0° lleva una trenza, el 180° la muestra por detrás.";

/** The hard "keep the style" lock. On by default when there is an original to respect. */
export const STRICT = [
  "CONSERVAR ESTILO (OBLIGATORIO, máxima prioridad): esto NO es un rediseño ni una reinterpretación.",
  "- Calca el personaje de la referencia tal cual. MISMAS proporciones y complexión exactas: NO lo adelgaces, NO lo estilices, NO cambies la altura, el ancho, la musculatura ni el tamaño de cabeza/manos/pies.",
  "- MISMO rostro, mismo peinado, misma ropa y accesorios, mismos detalles. MISMA paleta de colores exacta (no cambies tonos). MISMO grosor y estilo de línea y de sombreado, mismo nivel de detalle.",
  "- Lo único que cambia entre imágenes es la ORIENTACIÓN (en ángulos) o el FOTOGRAMA (en animaciones). Todo lo demás debe ser indistinguible del original.",
  "- Pasa SIEMPRE la imagen original como `--ref` en cada generación (y, para la vista que más se parezca a la original, usa `--edit` sobre ella para conservar el dibujo). Compara cada resultado con el original; si no es claramente el mismo personaje con el mismo estilo, descártalo y repítelo. Prefiere parecerte demasiado al original antes que \"mejorarlo\".",
].join("\n");

const refsNote = (slug: string, refs: readonly string[]) =>
  refs.length ? `Referencias en \`${refsDir(slug)}/\`: ${refs.join(", ")}. Son guía de pose, anatomía y manos; míralas antes de dibujar.` : "";

/** The exact colours sampled from the original, so the model keeps the palette (hex) instead of drifting. */
const paletteNote = (palette: readonly string[]) =>
  palette.length ? `PALETA EXACTA DEL PERSONAJE (muestreada del original). Usa EXCLUSIVAMENTE estos colores con sus mismos valores hex, sin cambiarlos, aclararlos, oscurecerlos ni re-iluminar: ${palette.join(", ")}. El resultado debe tener la MISMA paleta que el original.` : "";

/** The one-image-then-slice instruction. ONE generation keeps the character consistent; the studio
 *  cuts it into the individual angles, so nothing drifts and the files land in the right place. */
function stripInstr(slug: string, keepFront: boolean, fromPath: string, p: Pattern = MFU): string {
  const angles = keepFront ? p.angles.slice(1) : p.angles;
  const [cols, rows, size] = keepFront ? [4, 2, "1536x1024"] : [3, 3, "1024x1536"];
  const grid = `${charDir(slug)}/grid.png`;
  const cmd = keepFront
    ? `\`lemon-image --edit ${fromPath} --ref ${fromPath} --prompt "…" --size ${size} --out ${grid}\` (modo \`--edit\` sobre el original: así conserva el dibujo)`
    : `\`lemon-image ${fromPath ? `--ref ${fromPath} ` : ""}--prompt "…" --size ${size} --out ${grid}\``;
  return [
    `CÓMO GENERAR (clave para que el personaje NO cambie entre vistas): NO generes una imagen por ángulo por separado — eso hace que el diseño derive y cambie. Genera UNA SOLA imagen con las ${angles.length} vistas del MISMO personaje en una rejilla de ${cols}×${rows} (orden por filas, de izquierda a derecha): ${angles.map((g) => `${g}°`).join(", ")}. Fondo transparente, todas a la misma altura y con los pies alineados; idéntico rostro, ropa, colores, proporciones y línea en todas.`,
    `Comando: ${cmd}.`,
    `Luego recórtala en vistas individuales \`.webp\` con \`lemon-2d slice ${slug} --from ${grid} --cols ${cols} --rows ${rows}${keepFront ? " --keep-front" : ""}\` (el recorte escribe los \`.webp\`; borra \`grid.png\` al terminar). MÍRALAS: si alguna no es claramente el MISMO personaje con el mismo estilo, vuelve a generar la rejilla (no la aceptes). Al final monta las hojas con \`lemon-2d sheet ${slug}\`.`,
  ].join("\n");
}

/** First message for a character made from a text description (from scratch). */
export function createPrompt(slug: string, name: string, description: string, refs: readonly string[], preserve = false, palette: readonly string[] = [], p: Pattern = MFU): string {
  return [
    `Crea el personaje 2D «${name}» como turnaround completo en \`${posesDir(slug)}/\`.`,
    description.trim() || "Diseña el personaje a tu criterio, coherente y atractivo.",
    patternBrief(p),
    preserve ? STRICT : "",
    paletteNote(palette),
    refsNote(slug, refs),
    stripInstr(slug, false, "", p),
    QUALITY,
  ].filter(Boolean).join("\n\n");
}

/** First message for a character derived from an existing 2D image/design (keep identity, add angles). */
export function modifyPrompt(slug: string, name: string, from: Pick<Source2D, "path" | "slug">, description: string, refs: readonly string[], preserve = true, keepFront = false, palette: readonly string[] = [], p: Pattern = MFU): string {
  return [
    from.slug
      ? `Parte del personaje 2D «${from.slug}» para crear «${name}»: respeta su rostro, ropa y colores.`
      : `Parte del diseño 2D \`${from.path}\` para crear «${name}». Esa imagen es el personaje de referencia.`,
    keepFront
      ? `La vista frontal 0° (\`${posesDir(slug)}/${poseFile(0)}\`) YA está puesta: es el ORIGINAL del usuario. NO la toques ni la regeneres. Genera solo las otras ${p.angles.length - 1} vistas para que encajen EXACTAMENTE con ella (misma identidad, proporciones, paleta y estilo), usando \`--ref ${from.path}\` y la propia 0° como referencia.`
      : `Genera el turnaround completo (${p.angles.length} ángulos) del MISMO personaje, usando esa imagen como \`--ref ${from.path}\` en cada vista para no perder la identidad.`,
    description.trim() ? `Cambios pedidos (solo estos, nada más): ${description.trim()}` : "No cambies el diseño; solo complétalo en todos los ángulos.",
    preserve ? STRICT : "",
    paletteNote(palette),
    patternBrief(p),
    refsNote(slug, refs),
    stripInstr(slug, keepFront, keepFront ? `${posesDir(slug)}/${poseFile(0)}` : from.path, p),
    QUALITY,
  ].filter(Boolean).join("\n\n");
}

/** Movement animations offered as multi-select toggles. */
export const MOVE_PRESETS: { id: string; label: string }[] = [
  { id: "idle", label: "Idle" }, { id: "caminar", label: "Caminar" }, { id: "correr", label: "Correr" },
  { id: "saltar", label: "Saltar" }, { id: "agacharse", label: "Agacharse" }, { id: "dano", label: "Daño" }, { id: "morir", label: "Morir" },
];
/** Attack animations. Add your own too (each name is a separate attack you can define). */
export const ATTACK_PRESETS: { id: string; label: string }[] = [
  { id: "atacar", label: "Ataque básico" }, { id: "ataque-fuerte", label: "Ataque fuerte" }, { id: "combo", label: "Combo" },
  { id: "ataque-lejano", label: "A distancia" }, { id: "cargar", label: "Cargar" }, { id: "especial", label: "Especial" },
];
export const ANIM_PRESETS = [...MOVE_PRESETS, ...ATTACK_PRESETS];

/** What to generate in one go: the turnaround and/or several animations, in order. */
export interface Plan { turnaround: null | { from?: Pick<Source2D, "path" | "slug">; keepFront?: boolean }; anims: string[]; description: string; refs: readonly string[]; preserve: boolean; palette?: readonly string[] }

/** One agent message that generates everything selected, in order (angles first, then animations). */
export function batchPrompt(slug: string, name: string, o: Plan): string {
  const parts: string[] = [];
  const pal = o.palette ?? [];
  const total = (o.turnaround ? 1 : 0) + o.anims.length;
  if (total > 1) parts.push(`Vas a generar ${total} conjuntos para «${name}» (\`${slug}\`), EN ORDEN: primero los ángulos (si hay), luego las animaciones usando los ángulos ya hechos como referencia de identidad. Tras cada conjunto, monta las hojas con \`lemon-2d sheet ${slug}\`.`);
  if (o.turnaround) parts.push(o.turnaround.from ? modifyPrompt(slug, name, o.turnaround.from, o.description, o.refs, o.preserve, !!o.turnaround.keepFront, pal) : createPrompt(slug, name, o.description, o.refs, o.preserve, pal));
  for (const a of o.anims) parts.push(animPrompt(slug, name, animSlug(a), o.turnaround ? "" : o.description, o.refs, false, o.preserve, pal));
  return parts.join("\n\n──────────\n\n");
}

/** Ask the chat to redraw the angles that came out off-model or missing. */
export function fixPrompt(slug: string, missing: readonly number[]): string {
  return `Del personaje \`${slug}\` faltan o están fuera de modelo estos ángulos: ${missing.map((g) => `${g}°`).join(", ")}. Vuelve a generarlos iguales al resto (misma identidad y paleta) y vuelve a montar la hoja con \`lemon-2d sheet ${slug}\`.`;
}

/** First message to create (or extend) an animation of a character: run, attack, … */
/** Animation-quality guidance: make the motion read as alive and natural, part by part. */
const MOVEMENT = [
  "MOVIMIENTO (obligatorio, que se sienta vivo, realista y con peso):",
  "- Anima TODO el cuerpo de forma coherente, no solo una parte: cabeza, orejas/cuernos/cresta, cuello, torso, hombros, brazos, codos, manos/garras, caderas, piernas, rodillas, pies, y los detalles (cola, melena, tela) según la acción.",
  "- Aplica los principios de animación: anticipación, peso, arcos de movimiento, timing con aceleración y desaceleración (ease in/out), solapamiento y recuperación (follow-through). Nada rígido ni teletransportado entre fotogramas.",
  "- El cambio entre fotogramas consecutivos debe ser PEQUEÑO y continuo (por eso tantos fotogramas), y el bucle debe cerrar sin corte (el último encaja con el primero).",
].join("\n");

const ATTACK_MOTION = "ATAQUE IMPULSADO (obligatorio): el golpe debe tener fuerza real y verse impulsado — 1) carga/anticipación (el cuerpo se echa atrás, acumula tensión, flexiona rodillas/codos), 2) golpe explosivo hacia delante llevando el peso con cadera y hombro, brazo/arma extendiéndose con arco, 3) fotograma de IMPACTO más intenso (con estela/deformación de velocidad si procede), 4) recuperación hasta la pose base. Que se note la potencia y el peso.";

const ATTACK_RE = /atac|ataque|golpe|combo|especial|cargar|lanz|hechizo|disparo|corte|embest/;

export function animPrompt(slug: string, name: string, anim: string, description: string, refs: readonly string[], exists: boolean, preserve = true, palette: readonly string[] = []): string {
  const dir = animDir(slug, anim);
  const front = `${posesDir(slug)}/${poseFile(0)}`;
  return [
    exists
      ? `Rehaz o completa la animación «${anim}» del personaje «${name}» en \`${dir}/\`.`
      : `Añade al personaje «${name}» la animación «${anim}» en \`${dir}/\`.`,
    description.trim() || `Anima la acción «${anim}» de forma fluida, realista y con peso, en bucle.`,
    `Es EXACTAMENTE el mismo personaje del turnaround (\`individuales/\`): idéntico diseño, proporciones, paleta y línea. Úsalo como \`--ref\` en cada tira.`,
    preserve ? STRICT : "",
    paletteNote(palette),
    MOVEMENT,
    ATTACK_RE.test(anim) ? ATTACK_MOTION : "",
    `FOTOGRAMAS: por defecto 32 (muy fluido), salvo que se pida otro número — en ese caso respétalo. Como no caben tantos en una imagen, genera la animación en 4 TIRAS de 8 fotogramas (1×8) EN ORDEN; cada tira CONTINÚA el movimiento de la anterior. Pasa SIEMPRE como \`--ref\` el personaje (\`${front}\`) y, en las tiras 2–4, también el último fotograma de la tira anterior, para que el movimiento sea continuo y no cambie el diseño.`,
    `Por cada tira k = 0,1,2,3: \`lemon-image --ref ${front} --prompt "tira k: fotogramas (k·8)…(k·8+7) de «${anim}», movimiento continuo…" --size 1536x1024 --out ${dir}/strip-k.png\` y recórtala con \`lemon-2d slice ${slug} --anim ${anim} --from ${dir}/strip-k.png --cols 8 --start <k·8>\` (start 0, 8, 16, 24). Borra las \`strip-k.png\` al terminar; los fotogramas finales son \`.webp\` (los escribe el recorte).`,
    `MÍRALAS en orden; si el movimiento salta o el personaje cambia, repite esa tira. Al final monta las hojas con \`lemon-2d sheet ${slug}\` (crea \`laminas/${anim}.webp\`).`,
    refsNote(slug, refs),
    QUALITY,
  ].filter(Boolean).join("\n\n");
}
