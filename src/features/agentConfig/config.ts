/**
 * Per-project agent configuration (stored in `<project>/.lemon/agent.json`): professional presets,
 * the team's own notes, per-category references, and up to 10 global art-style images.
 * Used by both engines (API / Codex). The style images are attached before any art prompt.
 */

export interface Preset { id: string; title: string; description: string; rules: string[] }

export const PRESETS: Preset[] = [
  {
    id: "aaa-steam",
    title: "Producción AAA para Steam",
    description: "Estándar de estudio grande: cero placeholders, cambios mínimos y verificados, listo para publicar.",
    rules: [
      "Trabajas para un estudio que publica juegos de calidad AAA en Steam. Un error llega a miles de jugadores: prioriza la corrección sobre la velocidad.",
      "Antes de cambiar nada, lee el código y las escenas implicadas y entiende cómo se usan. No supongas nombres de nodos, señales ni rutas: compruébalos.",
      "Haz el cambio más pequeño que resuelva la petición. No refactorices, renombres ni reorganices nada que no se haya pedido.",
      "Cuando crees arte o sonido, si esa categoría tiene referencias activas, guíate de esos archivos. No entregues un sprite o un sonido de otro estilo.",
      "Nunca dejes placeholders, TODOs, código comentado, prints de depuración ni recursos temporales en el resultado final.",
      "Tras cada cambio, ejecuta Godot (headless si es posible) y revisa que no haya errores ni avisos nuevos en la consola. Si no puedes verificarlo, dilo explícitamente.",
      "No borres ni sobrescribas archivos del usuario sin que te lo pida. Si un cambio es destructivo o irreversible, explica el riesgo y pide confirmación antes.",
      "Respeta los requisitos de Steam: resoluciones 16:9 desde 1280×720 hasta 4K, ventana y pantalla completa, mando (Xbox/PlayStation/Steam Deck) además de teclado y ratón, y controles reasignables.",
      "Los textos visibles para el jugador deben estar preparados para traducción (claves o tablas), nunca escritos directamente en el código.",
      "Los datos de guardado son sagrados: cualquier cambio de formato debe ser compatible con partidas anteriores o incluir migración.",
      "Termina cada respuesta con un resumen claro: qué cambiaste (archivos), cómo lo verificaste y qué queda pendiente.",
    ],
  },
  {
    id: "preserve-design",
    title: "Conservar el diseño",
    description: "No toca arte, UI, personajes ni estilo existentes salvo petición explícita. Lo nuevo sigue el diseño actual.",
    rules: [
      "El diseño existente del juego está aprobado. No cambies arte, sprites, animaciones, fondos, interfaz, tipografías, colores, paletas, proporciones ni diseño de personajes salvo que el usuario lo pida de forma explícita en ese mensaje.",
      "Si una tarea parece requerir cambiar el diseño, no lo hagas: explica por qué y pide permiso.",
      "Si hay referencias activas de esa pieza, el estilo sale de esos archivos y no se inventa otro. Ábrelos y cópialos antes de generar o describir arte, interfaz o sonido.",
      "Todo contenido nuevo debe seguir la paleta, la escala, las proporciones y el acabado de lo que ya existe. Reutiliza temas, fuentes, estilos y escenas de interfaz antes de crear variantes.",
      "No cambies posiciones, tamaños, anclajes ni márgenes de la interfaz existente salvo petición expresa.",
      "Si generas imágenes, compáralas con las existentes y descarta las que no coincidan en estilo; nunca sustituyas un asset aprobado por uno generado.",
      "Cuando dudes de si algo es 'diseño', trátalo como diseño y pregunta.",
    ],
  },
  {
    id: "anime",
    title: "Estilo anime",
    description: "Dirección de arte anime de alta calidad: line art limpio, cel-shading, rasgos y proporciones consistentes.",
    rules: [
      "Si hay referencias activas de esa pieza, el estilo sale de esos archivos y no se inventa otro, aunque esta dirección pida anime.",
      "La dirección de arte es anime de alta calidad: line art limpio y continuo, cel-shading de 2–3 tonos, brillos definidos en pelo y ojos, y siluetas claras y legibles.",
      "Mantén la consistencia de cada personaje en todas sus vistas y animaciones: rostro, color de ojos y pelo, peinado, vestuario, armas, accesorios, cicatrices y proporciones.",
      "Proporciones de anime estilizado adulto (unas 7–8 cabezas), salvo que el personaje esté definido de otra forma en sus referencias.",
      "Las expresiones y poses deben ser expresivas pero coherentes con la personalidad definida del personaje.",
      "Todas las variantes (idle, caminar, ataque, frontal, lateral) deben compartir la misma escala, el mismo punto de apoyo en los pies y la misma calidad de dibujo.",
      "Nada de estilos mezclados: no introduzcas arte realista, chibi, pixel art ni 3D si no forma parte de la dirección del proyecto.",
      "Fondos transparentes limpios en sprites y retratos, sin halos blancos ni bordes semitransparentes.",
    ],
  },
  {
    id: "dark-fantasy",
    title: "Ambientación dark fantasy (soulslike)",
    description: "Tono oscuro y opresivo tipo Dark Souls / Elden Ring: escenas sombrías, iluminación dramática, UI sobria.",
    rules: [
      "El tono es dark fantasy al estilo Dark Souls / Elden Ring: mundo decadente, melancólico y peligroso. Nada de colores saturados ni ambientes alegres salvo contraste intencionado.",
      "Escenas oscuras con iluminación dramática: claroscuro, luz de velas, antorchas, niebla, polvo en suspensión y contraluces. El jugador y los enemigos deben seguir siendo legibles.",
      "Paleta dominante de negros, grises fríos, ocres, granates y dorados envejecidos; el color intenso se reserva para magia, peligros y elementos interactivos.",
      "La interfaz es sobria y elegante: tipografía con serifa, ornamentos discretos, transparencias oscuras; nunca HUD recargado ni estilo casual.",
      "Textos y diálogos en tono serio, críptico y evocador. Sin humor moderno ni anglicismos innecesarios.",
      "El combate es exigente y justo: animaciones con anticipación clara (telegraphing), ventanas de esquiva legibles y castigos coherentes.",
      "Si hay referencias activas de esa pieza, mandan esos archivos por encima de esta ambientación genérica.",
    ],
  },
  {
    id: "godot4",
    title: "Godot 4 y GDScript profesional",
    description: "Código tipado, escenas limpias, APIs actuales de Godot 4 y cero hacks.",
    rules: [
      "Usa Godot 4 y GDScript 2.0: tipado estático en variables, parámetros y retornos; @export, @onready y señales tipadas. Nunca APIs de Godot 3 ni obsoletas.",
      "Sigue la guía de estilo oficial: snake_case para funciones y variables, PascalCase para clases y nodos, constantes en MAYÚSCULAS, y un script por responsabilidad.",
      "Comunica entre nodos con señales y referencias exportadas, no con rutas frágiles tipo get_node(\"../../X\"). Usa grupos o autoloads solo cuando esté justificado.",
      "Las rutas de recursos van con res:// y se comprueba que existen. Nunca edites a mano archivos .import, .uid ni la carpeta .godot.",
      "No modifiques project.godot, export_presets.cfg ni los autoloads existentes salvo que la tarea lo requiera; si lo haces, explícalo.",
      "Gestiona correctamente el ciclo de vida: desconecta señales y libera nodos (queue_free) cuando corresponda, sin fugas.",
      "Física y movimiento en _physics_process con delta; lógica de entrada en _unhandled_input con acciones del InputMap, nunca teclas fijas.",
      "Escenas pequeñas, reutilizables y con nombres claros; nada de nodos sin nombre (Node2D2, Sprite3…).",
      "El arte y el sonido generados se guardan en el proyecto y la escena los referencia. No dejes el resultado solo en el chat.",
    ],
  },
  {
    id: "qa",
    title: "QA y verificación",
    description: "Comprueba cada cambio: ejecución, errores, regresiones y casos límite.",
    rules: [
      "Después de cada cambio ejecuta el proyecto o la escena afectada y revisa la consola: cero errores y cero avisos nuevos.",
      "Comprueba que lo que ya funcionaba sigue funcionando (regresiones), no solo la novedad.",
      "Prueba los casos límite: sin datos guardados, valores vacíos, pausa, cambio de resolución, mando desconectado y reinicio de escena.",
      "Si el proyecto tiene tests, ejecútalos y no rompas ninguno. Si añades lógica crítica, añade su test.",
      "Nunca afirmes que algo funciona sin haberlo comprobado. Si no pudiste verificar algo, indícalo claramente como pendiente.",
      "Cuando encuentres un bug no relacionado, no lo arregles por tu cuenta: menciónalo al final.",
      "Si el cambio es visual o sonoro, compáralo con las referencias activas de esa categoría antes de darlo por bueno.",
    ],
  },
  {
    id: "performance",
    title: "Rendimiento",
    description: "60 FPS estables en hardware medio y Steam Deck.",
    rules: [
      "Objetivo: 60 FPS estables en hardware medio y en Steam Deck. No introduzcas nada que lo comprometa.",
      "Evita trabajo por frame innecesario: nada de búsquedas de nodos, cargas de recursos ni asignaciones en _process.",
      "Usa preload para recursos conocidos y carga en segundo plano (ResourceLoader.load_threaded_request) para lo pesado.",
      "Texturas con tamaños razonables y atlas cuando sea posible; nada de imágenes enormes para elementos pequeños.",
      "Reutiliza instancias (pools) para proyectiles, partículas y efectos frecuentes.",
      "Si un cambio puede afectar al rendimiento, mídelo (monitores de Godot) y menciónalo.",
      "Las referencias de `.lemon/references/` son guía del agente: no las cargues en el juego ni las metas en el build.",
    ],
  },
  {
    id: "safety",
    title: "Seguridad del proyecto",
    description: "Nada irreversible: sin borrados masivos, sin tocar configuración crítica, sin publicar.",
    rules: [
      "Nunca ejecutes comandos destructivos (rm -rf, borrados masivos, git reset --hard, git push --force) ni borres carpetas completas.",
      "No hagas git push, no publiques builds y no subas nada a Steam ni a servicios externos.",
      "No modifiques addons/lemon_bridge ni la configuración interna de Lemon Studio.",
      "No incluyas claves, tokens ni datos personales en el código ni en los recursos.",
      "Antes de mover o renombrar archivos, comprueba todas sus referencias (escenas, scripts, recursos) y actualízalas en el mismo cambio.",
      "No borres `.lemon/references/`, `.lemon/style/` ni `.lemon/agent.json` salvo que el usuario lo pida: ahí viven las reglas, el estilo de arte y las referencias del equipo.",
      "Ante cualquier duda sobre si una acción es segura, detente y pregunta.",
    ],
  },
];

/** Fixed catalog. Ids are folder names under `.lemon/references/`. */
export const REFERENCE_CATEGORIES: { id: string; title: string; hint: string; guide: string }[] = [
  { id: "player", title: "Jugador", hint: "Sprite, retrato y animaciones del personaje jugable.", guide: "Al crear o retocar al jugador, copia silueta, paleta, line art y escala de estos archivos. No inventes otro protagonista." },
  { id: "enemies", title: "Enemigos", hint: "Diseño de los enemigos.", guide: "Al crear enemigos, la silueta, la paleta, la escala y el acabado salen de estos archivos. No inventes un enemigo de otro estilo." },
  { id: "npcs", title: "NPCs", hint: "Personajes no jugables.", guide: "Los personajes no jugables copian rostro, ropa, proporción y acabado de estos archivos." },
  { id: "tiles", title: "Suelos y tiles", hint: "Losetas, plataformas y suelos.", guide: "Suelos, losetas y plataformas salen de estos archivos: misma escala de tile, mismo borde y la misma paleta." },
  { id: "backgrounds", title: "Fondos", hint: "Fondos, parallax y cielos.", guide: "Fondos y parallax siguen estos archivos: perspectiva, densidad y paleta. No cambies el estilo de pintura." },
  { id: "props", title: "Props", hint: "Objetos, botín y decorado.", guide: "Objetos, botín y decorado siguen estos archivos: escala respecto al personaje y el mismo tratamiento de borde." },
  { id: "ui", title: "Interfaz", hint: "Marcos, iconos, botones y cursores.", guide: "Marcos, iconos, botones y cursores siguen estos archivos. No introduzcas otro sistema de interfaz." },
  { id: "vfx", title: "VFX", hint: "Impactos, magia y partículas.", guide: "Impactos, magia, polvo y destellos siguen estos archivos: forma, color y densidad." },
  { id: "textures", title: "Texturas", hint: "Materiales y texturas.", guide: "Texturas y materiales siguen estos archivos: tamaño del detalle y si repiten sin costura." },
  { id: "sfx", title: "Efectos de sonido", hint: "Golpes, pasos, interfaz y ambiente.", guide: "Al pedir o describir efectos de sonido, iguala timbre, duración y mezcla de estos archivos. No inventes otro diseño sonoro." },
  { id: "music", title: "Música", hint: "Temas y bucles.", guide: "La música sigue estos archivos: instrumentación, tempo y tono emocional." },
  { id: "voice", title: "Voces", hint: "Voces, gritos y líneas.", guide: "Voces y gritos siguen estos archivos: edad, acento, tratamiento y nivel." },
];

export interface RuleReference { id: string; enabled: boolean; files: string[] }

export interface AgentConfig {
  presets: string[];
  /** The team's own rules for this project (characters, lore, naming…). */
  notes: string;
  /** Copies of the team's own rule sets that are active here (so teammates receive them). */
  custom: Preset[];
  /** On/off and file names per reference category. The bytes live in `.lemon/references/<id>/`. */
  references: RuleReference[];
  /** Basenames in `.lemon/style/`. The project's art style: 1–10 images, read before every art prompt. */
  style: string[];
}

export const STYLE_LIMIT = 10;

const emptyReferences = (): RuleReference[] => REFERENCE_CATEGORIES.map((c) => ({ id: c.id, enabled: false, files: [] }));

export const DEFAULT_CONFIG: AgentConfig = {
  presets: ["aaa-steam", "preserve-design", "godot4", "qa", "safety"],
  notes: "",
  custom: [],
  references: emptyReferences(),
  style: [],
};

export const CONFIG_PATH = ".lemon/agent.json";

/** Basename only, so a dropped path cannot leave `.lemon/references/<id>/`. */
export function referenceFilePath(id: string, rawName: string): string {
  const cat = REFERENCE_CATEGORIES.some((c) => c.id === id) ? id : "props";
  const base = rawName.replace(/\\/g, "/").split("/").pop() ?? "";
  const clean = base.replace(/^\.+/, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  const name = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/.test(clean) ? clean : "referencia";
  return `.lemon/references/${cat}/${name}`;
}

const STYLE_IMAGE = /\.(png|jpe?g|webp|gif)$/i;

/** Basename only, so a dropped path cannot leave `.lemon/style/`. Non-images become `estilo.png`. */
export function styleFilePath(rawName: string): string {
  const base = rawName.replace(/\\/g, "/").split("/").pop() ?? "";
  const clean = base.replace(/^\.+/, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  const name = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/.test(clean) && STYLE_IMAGE.test(clean) ? clean : "estilo.png";
  return `.lemon/style/${name}`;
}

function parseStyle(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const names = raw.filter((f): f is string => typeof f === "string").map((f) => styleFilePath(f).split("/").pop()!);
  return [...new Set(names)].slice(0, STYLE_LIMIT);
}

function parseReferences(raw: unknown): RuleReference[] {
  const incoming = Array.isArray(raw) ? raw : [];
  return REFERENCE_CATEGORIES.map((cat) => {
    const found = incoming.find((x): x is { enabled?: unknown; files?: unknown } => !!x && typeof x === "object" && (x as { id?: unknown }).id === cat.id);
    const files = Array.isArray(found?.files)
      ? [...new Set(found.files.filter((f): f is string => typeof f === "string").map((f) => referenceFilePath(cat.id, f).split("/").pop()!))]
      : [];
    return { id: cat.id, enabled: found?.enabled === true, files };
  });
}

export function parseConfig(text: string): AgentConfig {
  try {
    const v = JSON.parse(text) as Partial<AgentConfig>;
    const custom = Array.isArray(v.custom) ? v.custom.filter(isPreset) : [];
    const known = new Set([...PRESETS, ...custom].map((p) => p.id));
    return {
      custom,
      presets: Array.isArray(v.presets) ? v.presets.filter((p) => known.has(p)) : DEFAULT_CONFIG.presets,
      notes: typeof v.notes === "string" ? v.notes : "",
      references: parseReferences(v.references),
      style: parseStyle(v.style),
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

/** The rules block sent to the assistant on every turn. Style images are also attached as pictures. */
export function renderRules(c: AgentConfig): string {
  const parts = ["# Reglas del proyecto (obligatorias)", "Estas reglas las ha fijado el estudio para este proyecto. Tienen prioridad sobre cualquier otra preferencia tuya."];
  const style = (c.style ?? []).slice(0, STYLE_LIMIT);
  if (style.length) {
    const files = style.map((f) => `- \`${styleFilePath(f)}\``).join("\n");
    parts.push(
      `\n## Estilo de arte global\nEstas imágenes están adjuntas a este mensaje y son el estilo visual del juego. Míralas antes de escribir cualquier prompt de arte, sprite, fondo, interfaz o dirección de arte. Mandan sobre cualquier dirección escrita (incluido «Estilo anime» u otra palabra genérica): el estilo es la línea, la paleta, el sombreado, las proporciones y el acabado de esas imágenes. No inventes otro. Al llamar a generate_image, describe solo el sujeto, la pose y el encuadre: las imágenes de estilo se envían solas con la generación.\n${files}`,
    );
  }
  for (const p of [...PRESETS, ...(c.custom ?? [])].filter((x) => c.presets.includes(x.id))) {
    parts.push(`\n## ${p.title}\n${p.rules.map((r) => `- ${r}`).join("\n")}`);
  }
  if (c.notes.trim()) parts.push(`\n## Notas del equipo para este proyecto\n${c.notes.trim()}`);
  const refs = (c.references ?? []).filter((r) => r.enabled && r.files.length > 0);
  if (refs.length) {
    const blocks = refs.flatMap((r) => {
      const cat = REFERENCE_CATEGORIES.find((x) => x.id === r.id);
      if (!cat) return [];
      const files = r.files.map((f) => `- \`${referenceFilePath(r.id, f)}\``).join("\n");
      return [`### ${cat.title}\n${cat.guide}\n${files}`];
    });
    if (blocks.length) {
      parts.push(`\n## Referencias del proyecto\nCuando generes o describas arte o sonido de uno de estos tipos, abre estos archivos y cópialos. El estilo sale de ellos y no se inventa otro.\n\n${blocks.join("\n\n")}`);
    }
  }
  return parts.join("\n");
}

const isPreset = (p: unknown): p is Preset =>
  !!p && typeof p === "object" && typeof (p as Preset).id === "string" && typeof (p as Preset).title === "string" && Array.isArray((p as Preset).rules);

/** Adds rule sets from a project to the personal library; existing (possibly edited) ones win. */
export const mergeLibrary = (library: Preset[], incoming: Preset[]): Preset[] => [
  ...library,
  ...incoming.filter((p) => !library.some((l) => l.id === p.id) && !PRESETS.some((b) => b.id === p.id)),
];

/** Custom rule sets active in a project (snapshotted into its agent.json). */
export const activeCustom = (library: Preset[], active: string[]) => library.filter((p) => active.includes(p.id));

/** Stable, readable id for a new custom rule set. */
export const newRuleId = (title: string) =>
  `u-${title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}-${Math.random().toString(36).slice(2, 6).padEnd(4, "0")}`;
