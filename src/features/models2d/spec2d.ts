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

/** Hard colour rule: the model keeps drifting to grey/desaturated output — forbid it at top priority. */
const COLOR = [
  "COLOR (OBLIGATORIO, MÁXIMA PRIORIDAD): entrega el personaje CON SU COLOR PLENO y saturado. PROHIBIDO devolverlo en gris, en escala de grises, monocromo, sepia, desaturado, lavado, apagado o \"desteñido\". NO bajes la saturación ni cambies el tono (hue) de ningún color.",
  "- Si hay referencia o paleta, respeta EXACTAMENTE esos colores: mismo tono y misma saturación que el original, sin aclararlos, oscurecerlos ni grisarlos.",
  "- Si es desde cero, usa una paleta con COLOR REAL y saturación natural; el gris neutro solo como detalle, nunca como color dominante del personaje.",
  "- Antes de dar por bueno un resultado, comprueba que NO ha salido grisáceo ni desaturado respecto a lo pedido; si lo está, repítelo.",
].join("\n");

const refsNote = (slug: string, refs: readonly string[]) =>
  refs.length ? `Referencias en \`${refsDir(slug)}/\`: ${refs.join(", ")}. Son guía de pose, anatomía y manos; míralas antes de dibujar.` : "";

/** The exact colours sampled from the original, so the model keeps the palette (hex) instead of drifting. */
const paletteNote = (palette: readonly string[]) =>
  palette.length ? `PALETA EXACTA DEL PERSONAJE (muestreada del original). Usa EXCLUSIVAMENTE estos colores con sus mismos valores hex, sin cambiarlos, aclararlos, oscurecerlos ni re-iluminar: ${palette.join(", ")}. El resultado debe tener la MISMA paleta que el original.` : "";

/** Clean-background rule: the #1 artifact is a faint haze/glow around the body. Forbid it hard. */
const CLEAN = [
  "FONDO Y BORDES (obligatorio): fondo 100% transparente y totalmente limpio. PROHIBIDO cualquier cosa alrededor del personaje: nada de neblina, bruma, niebla, humo, polvo, aura, resplandor/glow, halo, partículas, destellos, viñeta, degradado de fondo, luz de ambiente ni sombra proyectada al suelo. SOLO el personaje, recortado con bordes nítidos sobre transparencia total; el resto de la imagen debe ser píxeles 100% transparentes (alfa 0).",
  "NO cambies ningún color ni tono: usa los hex EXACTOS del original, sin re-iluminar, sin tintes, sin variar saturación o brillo.",
].join("\n");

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
    fromPath ? `El diseño de referencia (\`${fromPath}\`) puede estar en CUALQUIER ángulo: MÍRALO e identifica a cuál de los ${angles.length} corresponde; dibuja esa vista igual al original y el resto girando alrededor. NO asumas que es el frontal.` : "",
    `TAMAÑO Y PROPORCIONES IDÉNTICOS: el personaje debe ocupar la MISMA altura y escala en las ${angles.length} vistas${fromPath ? " y respecto al original" : ""} — mismas proporciones de cabeza, torso, extremidades; NO lo agrandes, encojas ni estilices entre vistas. El escorzo solo acorta la proyección, no cambia el tamaño real.`,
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
    COLOR,
    paletteNote(palette),
    CLEAN,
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
    COLOR,
    paletteNote(palette),
    CLEAN,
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
export interface Plan { turnaround: null | { from?: Pick<Source2D, "path" | "slug">; keepFront?: boolean }; anims: string[]; description: string; refs: readonly string[]; preserve: boolean; palette?: readonly string[]; view?: View }

/** One agent message that generates everything selected, in order (angles first, then animations). */
export function batchPrompt(slug: string, name: string, o: Plan): string {
  const parts: string[] = [];
  const pal = o.palette ?? [];
  const total = (o.turnaround ? 1 : 0) + o.anims.length;
  if (total > 1) parts.push(`Vas a generar ${total} conjuntos para «${name}» (\`${slug}\`), EN ORDEN: primero los ángulos (si hay), luego las animaciones usando los ángulos ya hechos como referencia de identidad. Tras cada conjunto, monta las hojas con \`lemon-2d sheet ${slug}\`.`);
  if (o.turnaround) parts.push(o.turnaround.from ? modifyPrompt(slug, name, o.turnaround.from, o.description, o.refs, o.preserve, !!o.turnaround.keepFront, pal) : createPrompt(slug, name, o.description, o.refs, o.preserve, pal));
  for (const a of o.anims) parts.push(animPrompt(slug, name, animSlug(a), o.turnaround ? "" : o.description, o.refs, false, o.preserve, pal, o.view ?? 90));
  return parts.join("\n\n──────────\n\n");
}

/** Modify ONE set (the turnaround or a specific animation) using its current frames as the base. */
export function modifySetPrompt(slug: string, name: string, set: string, description: string, palette: readonly string[] = [], view: View = 90): string {
  const isAnim = set !== "apose";
  const where = isAnim ? animDir(slug, set) : posesDir(slug);
  return [
    `MODIFICA ${isAnim ? `la animación «${set}»` : "el turnaround (9 ángulos)"} del personaje «${name}».`,
    `Parte de lo que YA existe en \`${where}/\` como base y referencia: míralo y consérvalo, salvo lo que se pida cambiar. Mantén identidad, estilo, proporciones, TAMAÑO y paleta EXACTOS.`,
    `CAMBIO PEDIDO (aplica SOLO esto, nada más): ${description.trim() || "mejóralo manteniendo todo lo demás."}`,
    COLOR,
    paletteNote(palette),
    CLEAN,
    isAnim ? [vistaNote(slug, view), ANATOMY, MOVEMENT, ATTACK_RE.test(set) ? ATTACK_MOTION : "", LOOP_RE.test(set) ? LOOP : ""].filter(Boolean).join("\n\n") : "",
    isAnim
      ? `Regenera los fotogramas como antes (tiras de 8, pasando como \`--ref\` los fotogramas actuales y el personaje) y recórtalos con \`lemon-2d slice ${slug} --anim ${set} --from ${animDir(slug, set)}/strip-k.png --cols 8 --start <k·8>\`. Al terminar: \`lemon-2d sheet ${slug}\`.`
      : `Regenera la rejilla 3×3 (pasando como \`--ref\` las vistas actuales) y recórtala con \`lemon-2d slice ${slug} --from ${charDir(slug)}/grid.png --cols 3 --rows 3\`. Al terminar: \`lemon-2d sheet ${slug}\`.`,
    QUALITY,
  ].filter(Boolean).join("\n\n");
}

/** Ask the chat to redraw the angles that came out off-model or missing. */
export function fixPrompt(slug: string, missing: readonly number[]): string {
  return `Del personaje \`${slug}\` faltan o están fuera de modelo estos ángulos: ${missing.map((g) => `${g}°`).join(", ")}. Vuelve a generarlos iguales al resto (misma identidad y paleta) y vuelve a montar la hoja con \`lemon-2d sheet ${slug}\`.`;
}

/** First message to create (or extend) an animation of a character: run, attack, … */
/** The gameplay view an animation is drawn in: 90° profile (side-scroller) or 0° front (town NPCs). */
export type View = 90 | 0;
function vistaNote(slug: string, view: View): string {
  if (view === 0) {
    return `VISTA DE JUEGO (obligatorio salvo que se pida otro ángulo): este personaje es un NPC/diálogo, así que la animación va en vista FRONTAL a 0° (de cara), mirando al jugador. Dibuja TODOS los fotogramas de frente — nunca de perfil, de espaldas ni en 3/4. Toma la identidad, el tamaño y las proporciones de la vista 0° (\`${posesDir(slug)}/${poseFile(0)}\`); pásala como \`--ref\`.`;
  }
  return `VISTA DE JUEGO (obligatorio salvo que se pida otro ángulo): es un juego 2D de scroll LATERAL, así que esta animación va en vista de PERFIL a 90° (de lado), con el personaje mirando a la DERECHA. Dibuja TODOS los fotogramas en ese perfil — nunca de frente, de espaldas ni en 3/4. Toma la identidad, el tamaño y las proporciones de la vista 90° del turnaround (\`${posesDir(slug)}/${poseFile(90)}\`); pásala como \`--ref\`.`;
}

/** Animation-quality guidance: hyper-real, physics-driven, every part alive. */
const ANATOMY = [
  "ESTUDIA EL PERSONAJE ANTES DE ANIMAR: mira sus vistas e identifica CADA parte real de ESTE enemigo — cabeza, mandíbula/hocico, ojos, orejas/cuernos/cresta/espinas, cuello, hombros, brazos, codos, muñecas, manos/garras y cada dedo, pecho, torso, caderas, muslos, rodillas, pies/zarpas, y los extras propios (alas, cola, melena, tela, cadenas, púas). La animación debe mover TODAS esas partes con su propia inercia y desfase. NADA estático: si algo no es el foco de la acción, igualmente respira, oscila o reacciona (cola que contrapesa, orejas que vibran, pecho que sube y baja, dedos que se tensan).",
].join("\n");

const MOVEMENT = [
  "MOVIMIENTO HIPERREALISTA (obligatorio, con física de verdad y peso real):",
  "- Cadena cinemática desde el SUELO: las piernas empujan → la cadera rota → el torso → los hombros → brazos → codos → muñecas → manos. El movimiento nace de la pelvis y las piezas lejanas van RETRASADAS (overlapping/drag), no todas a la vez.",
  "- Física: gravedad, inercia, transferencia y cambio de peso entre pies, contacto con el suelo creíble (sin deslizar), arcos amplios (nada de trayectorias rectas), y conservación del momento.",
  "- Principios: anticipación (carga) → acción → recuperación; ease in/out (aceleración y frenado), squash & stretch sutil, follow-through y solapamiento. Las piezas blandas (pecho, melena, cola, tela) arrancan y frenan con retraso y rebote amortiguado.",
  "- Reparte los fotogramas por DINÁMICA, no uniforme: más dibujos donde el movimiento es lento o cambia de dirección, muy pocos en los golpes/impactos rápidos (snap), para que se sienta la velocidad. Entre fotogramas consecutivos, cambios pequeños y continuos; el ciclo cierra sin corte.",
  "- PROHIBIDO lo estático o rígido: nada de mover el dibujo entero como un bloque, ni partes congeladas, ni poses que se teletransportan.",
].join("\n");

const ATTACK_MOTION = [
  "ATAQUE HIPERREALISTA (obligatorio — LA FÍSICA Y EL IMPULSO SON LO MÁS IMPORTANTE DE ESTA ANIMACIÓN). Un golpe plano que nace del centro del pecho/torso sin carga y sin arco está TERMINANTEMENTE PROHIBIDO: es irreal y queda feo.",

  "PASO 0 — ELIGE EL TIPO DE IMPULSO ANTES DE DIBUJAR (decídelo según el ataque, el arma y la anatomía de ESTE enemigo). Hay 3 orígenes de fuerza y cada uno tiene su física:",
  "  • ASCENDENTE (impulso DESDE ABAJO): gancho/uppercut, zarpazo que sube, barrido bajo, golpe que levanta. El brazo/garra ARRANCA abajo, cerca del suelo o la cadera, y SUBE en un arco hacia arriba. El impulso nace de FLEXIONAR las piernas y EXTENDERLAS de golpe (empuje vertical): las rodillas se estiran, la cadera sube, el cuerpo se ELEVA o se pone de puntillas siguiendo el golpe. Ideal para garras, colmillos que embisten hacia arriba, lanzar al rival por el aire.",
  "  • DESCENDENTE (impulso DESDE ARRIBA): martillazo, hachazo, zarpazo que baja, pisotón, caída de peso. El brazo/garra/arma se LEVANTA por encima de la cabeza en la carga y CAE con TODO el peso del cuerpo. En el impacto las rodillas se flexionan absorbiendo, el torso se dobla hacia delante-abajo y el centro de masa BAJA. Ideal para aplastar, golpes pesados, criaturas grandes.",
  "  • FRONTAL/RECTO (DESDE EL CENTRO = OTRO tipo de ataque, NUNCA un swing plano): estocada, embestida, puñetazo recto, mordisco lanzado, placaje, o disparo/proyectil a distancia. Aquí el cuerpo NO barre con el brazo: se RETRAE cargando y se LANZA hacia delante en línea recta — el impulso es la extensión EXPLOSIVA de las piernas que desplaza todo el centro de masa hacia el objetivo (lunge). El brazo/arma sale recto como una punta; o, si es a distancia, el cuerpo se abre y expulsa el proyectil. Reserva el origen-centro SOLO para estos casos.",

  "CUÁNDO USAR CADA UNO (regla de decisión):",
  "  - Garra/zarpa/gancho/golpe que sube → ASCENDENTE. Martillo/hacha/mazo/peso/caída/pisotón → DESCENDENTE. Lanza/pincho/puñetazo recto/embestida/mordisco/placaje/disparo/proyectil/hechizo → FRONTAL (estocada o lanzamiento).",
  "  - Si el nombre no lo aclara, NO uses el frontal-plano por defecto: elige ASCENDENTE o DESCENDENTE (tienen impulso claro del suelo o del peso y se ven potentes). El frontal-recto es solo para estocadas, embestidas y ataques a distancia.",
  "  - Combos: encadena orígenes distintos (p.ej. zarpazo ascendente → hachazo descendente) para que no se repita la misma trayectoria.",

  "FASES (sea cual sea el tipo elegido):",
  "1) CARGA/ANTICIPACIÓN: el cuerpo se COILA en dirección CONTRARIA al golpe acumulando torsión — el miembro atacante se retrae hacia el origen del impulso elegido (abajo para ascendente, arriba para descendente, atrás para frontal), el hombro rota, el codo se flexiona, la garra se arma; el peso baja a las piernas (rodillas flexionadas), cadera y torso rotan cargando tensión. Cola/alas/otra mano contrapesan.",
  "2) GOLPE (látigo de la cadena cinética): la fuerza SALE DEL SUELO → piernas empujan → cadera rota → torso → hombro → codo → muñeca → garra/arma, EN ESE ORDEN, NUNCA arrancando del centro del cuerpo. El miembro describe el ARCO propio del tipo elegido (arco que sube, arco que baja, o lunge recto); el cuerpo entero se desplaza e inclina siguiendo el golpe y el peso se transfiere al pie adelantado.",
  "3) IMPACTO: 1-2 fotogramas de contacto con máxima extensión y tensión, cuerpo en su punto más comprometido (más arriba / más abajo / más adelantado según el tipo), con ligera deformación y estela de velocidad (smear).",
  "4) FOLLOW-THROUGH: el miembro NO frena en seco — sigue su arco por inercia MÁS ALLÁ del objetivo y el torso sigue rotando antes de frenar.",
  "5) RECUPERACIÓN: el cuerpo vuelve a la guardia amortiguando y reasentando el peso, sin teletransportarse a la pose inicial.",
  "Timing: muchos fotogramas lentos en la carga y la recuperación, poquísimos y muy rápidos en el golpe (snap). Que se SIENTA de dónde nace el impulso, el peso real y la velocidad.",
  "SILUETA Y POSES CLAVE (clave para que NO se vea plano): la pose de CARGA y la de GOLPE deben ser GRANDES, dinámicas y MUY distintas del idle y entre sí — brazo/garra claramente armados (arriba, atrás o abajo según el tipo), cuerpo torsionado, base amplia y silueta legible de un vistazo, como una pose de acción de lucha. PROHIBIDO quedarse en un encogimiento/cuclillas tímido con el brazo pegado al cuerpo: eso es \"0 impulso\" y queda feo. El miembro atacante debe EXTENDERSE al máximo comprometiéndose con el golpe.",
].join("\n");

const ATTACK_RE = /atac|ataque|golpe|combo|especial|cargar|lanz|hechizo|disparo|corte|embest|garra|zarpa|mordis|pisot|barrid|estocad|puñet|punet|patad|latig|placaj|tajo|swing|punch|kick|slash|claw/;

/** Cyclic animations that must loop seamlessly (vs one-shots like attack/die/jump). */
const LOOP_RE = /idle|camin|corr|trot|sprint|flot|nad|vuel|respir|espera|quiet|run|walk|fly|swim|hover/;
const LOOP = "BUCLE PERFECTO (esta animación se REPITE): el salto del ÚLTIMO fotograma al PRIMERO debe ser EXACTAMENTE igual de pequeño que entre cualquier par de fotogramas consecutivos — sin tirón. NO termines en una pose de reposo ni repitas el primer fotograma al final; el último fotograma deja el cuerpo justo ANTES de la pose inicial, de forma que al volver al fotograma 1 el movimiento CONTINÚE. Revisa: último → primero debe ser solo un paso más del ciclo.";

export function animPrompt(slug: string, name: string, anim: string, description: string, refs: readonly string[], exists: boolean, preserve = true, palette: readonly string[] = [], view: View = 90): string {
  const dir = animDir(slug, anim);
  const front = `${posesDir(slug)}/${poseFile(view)}`; // gameplay animations use the priority view (90° profile / 0° front)
  return [
    exists
      ? `Rehaz o completa la animación «${anim}» del personaje «${name}» en \`${dir}/\`.`
      : `Añade al personaje «${name}» la animación «${anim}» en \`${dir}/\`.`,
    description.trim() || `Anima la acción «${anim}» de forma fluida, realista y con peso, en bucle.`,
    `Es EXACTAMENTE el mismo personaje del turnaround (\`individuales/\`): idéntico diseño, proporciones, paleta y línea. Úsalo como \`--ref\` en cada tira.`,
    vistaNote(slug, view),
    preserve ? STRICT : "",
    COLOR,
    paletteNote(palette),
    CLEAN,
    ANATOMY,
    MOVEMENT,
    ATTACK_RE.test(anim) ? ATTACK_MOTION : "",
    LOOP_RE.test(anim) ? LOOP : "",
    `FOTOGRAMAS: por defecto 32 (muy fluido), salvo que se pida otro número — en ese caso respétalo. Como no caben tantos en una imagen, genera la animación en 4 TIRAS de 8 fotogramas (1×8) EN ORDEN; cada tira CONTINÚA el movimiento de la anterior. Pasa SIEMPRE como \`--ref\` el personaje (\`${front}\`) y, en las tiras 2–4, también el último fotograma de la tira anterior, para que el movimiento sea continuo y no cambie el diseño.`,
    `Por cada tira k = 0,1,2,3: \`lemon-image --ref ${front} --prompt "tira k: fotogramas (k·8)…(k·8+7) de «${anim}», movimiento continuo…" --size 1536x1024 --out ${dir}/strip-k.png\` y recórtala con \`lemon-2d slice ${slug} --anim ${anim} --from ${dir}/strip-k.png --cols 8 --start <k·8>\` (start 0, 8, 16, 24). Borra las \`strip-k.png\` al terminar; los fotogramas finales son \`.webp\` (los escribe el recorte).`,
    `MÍRALAS en orden; si el movimiento salta o el personaje cambia, repite esa tira. Al final monta las hojas con \`lemon-2d sheet ${slug}\` (crea \`laminas/${anim}.webp\`).`,
    refsNote(slug, refs),
    QUALITY,
  ].filter(Boolean).join("\n\n");
}
