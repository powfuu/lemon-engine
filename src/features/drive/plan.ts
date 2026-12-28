/**
 * Motor Drive AI — the pure part: the wave model, the task file the worker keeps on disk, and
 * every prompt. Long runs work because the plan, the journal and the results live in files
 * (`.lemon/drive/<wave>/<run>/`): each task is one turn in a fresh engine session that reads
 * them, so hours of work never overflow a conversation.
 */

export type WaveStatus = "draft" | "queued" | "running" | "done" | "failed" | "stopped";
export type TaskStatus = "pending" | "doing" | "done" | "blocked";

export interface DriveTask {
  id: string;
  title: string;
  detail?: string;
  stage?: string;
  verify?: string;
  status: TaskStatus;
  result?: string;
}

export interface TaskFile { tasks: DriveTask[]; complete: boolean }

export interface WaveRun { id: string; threadId: string; startedAt: number; endedAt?: number; status: WaveStatus }

export interface Wave {
  id: string;
  projectId: string;
  title: string;
  objective: string;
  details: string;
  /** Links (videos, pages) to study first, one per line. */
  references: string;
  roles: string[];
  /** One criterion per line; the report marks each ✓ or ✗. */
  criteria: string;
  limits: string;
  /** Stages the plan must cover, in order (optional), one per line. */
  milestones: string;
  permissions: { art: boolean; generate: boolean; code: boolean; scenes: boolean };
  evidence: { tests: boolean; video: boolean; images: boolean };
  /** Minimum minutes of work (0 = until the plan is done). */
  budget: number;
  status: WaveStatus;
  createdAt: number;
  queuedAt?: number;
  startedAt?: number;
  endedAt?: number;
  /** Current run. */
  runId?: string;
  threadId?: string;
  runs?: WaveRun[];
  /** What the worker is doing now. */
  phase?: string;
  tasks?: DriveTask[];
  cycle?: number;
  report?: string;
  error?: string;
  /** Status before it was queued (a stopped/failed run resumes) and whether to start over. */
  resumeFrom?: WaveStatus;
  fresh?: boolean;
}

export const ROLES: { id: string; title: string; brief: string }[] = [
  { id: "artdir", title: "Art Director", brief: "Director de arte: fija el estilo a partir de las referencias, exige coherencia en línea, paleta, luz y escala, y rechaza cualquier pieza que no esté al nivel." },
  { id: "tech-art", title: "Technical Artist", brief: "Artista técnico: genera e integra arte en Godot (texturas, tiles, parallax, shaders, iluminación, VFX) sin romper colisiones, escala ni rendimiento." },
  { id: "gameplay", title: "Smart Gameplay Engineer", brief: "Ingeniero de lógica de juego: entiende los sistemas existentes antes de tocarlos y aplica criterio de diseño (ritmo, recompensa, dificultad, legibilidad) con números concretos." },
  { id: "level", title: "Level Designer", brief: "Diseñador de niveles: analiza el mapa (rutas, zonas, puntos de interés, visibilidad, progresión) y coloca contenido de forma estratégica, justificando cada posición." },
  { id: "qa", title: "QA Engineer", brief: "Ingeniero de QA: desconfía de todo, escribe pruebas reproducibles (tests/*.gd), las ejecuta, busca casos límite y no da nada por bueno sin evidencia (pruebas, capturas, vídeo)." },
  { id: "perf", title: "Performance Engineer", brief: "Ingeniero de rendimiento: mide antes y después (FPS, memoria, tiempos de carga) y no acepta regresiones." },
];

export const BUDGETS: { minutes: number; label: string }[] = [
  { minutes: 0, label: "Hasta terminar el plan" },
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 hora" },
  { minutes: 120, label: "2 horas" },
  { minutes: 300, label: "5 horas" },
  { minutes: 600, label: "Toda la noche (10 h)" },
];

export const driveDir = (waveId: string, runId: string) => `.lemon/drive/${waveId}/${runId}`;

export function newWave(projectId: string, id: string): Wave {
  return {
    id,
    projectId,
    title: "",
    objective: "",
    details: "",
    references: "",
    roles: ["artdir", "tech-art", "qa"],
    criteria: "",
    limits: "",
    milestones: "",
    permissions: { art: true, generate: true, code: true, scenes: true },
    evidence: { tests: true, video: true, images: true },
    budget: 120,
    status: "draft",
    createdAt: Date.now(),
  };
}

/** Older waves (first version) get the new fields. */
export function upgradeWave(w: Partial<Wave> & { id: string; projectId: string }): Wave {
  const base = newWave(w.projectId, w.id);
  return {
    ...base,
    ...w,
    permissions: { ...base.permissions, ...(w.permissions ?? {}) },
    evidence: { ...base.evidence, ...(w.evidence ?? {}) },
    references: typeof w.references === "string" ? w.references : "",
    milestones: typeof w.milestones === "string" ? w.milestones : "",
    budget: typeof w.budget === "number" ? w.budget : 0,
    roles: Array.isArray(w.roles) ? w.roles.filter((r) => ROLES.some((x) => x.id === r)) : base.roles,
  } as Wave;
}

const STATUSES: TaskStatus[] = ["pending", "doing", "done", "blocked"];

/** Reads the worker's tasks.json; a readable error otherwise (fed back to the worker). */
export function parseTasks(text: string): TaskFile | string {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return `tasks.json no es JSON válido: ${String(e).slice(0, 160)}`;
  }
  const raw = Array.isArray(v) ? v : (v as { tasks?: unknown })?.tasks;
  if (!Array.isArray(raw)) return "tasks.json debe ser { \"tasks\": [ … ] }";
  const seen = new Set<string>();
  const tasks: DriveTask[] = [];
  for (const [i, t] of raw.entries()) {
    if (!t || typeof t !== "object") continue;
    const o = t as Record<string, unknown>;
    const title = typeof o.title === "string" ? o.title.trim() : "";
    if (!title) continue;
    let id = typeof o.id === "string" || typeof o.id === "number" ? String(o.id).trim() : `T${i + 1}`;
    while (seen.has(id)) id = `${id}b`;
    seen.add(id);
    const status = STATUSES.find((s) => s === o.status) ?? "pending";
    const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim().slice(0, 2000) : undefined);
    tasks.push({ id, title: title.slice(0, 300), detail: str(o.detail), stage: str(o.stage), verify: str(o.verify), status, result: str(o.result) });
    if (tasks.length >= 400) break;
  }
  if (!tasks.length) return "tasks.json no tiene tareas (cada una necesita al menos \"title\")";
  return { tasks, complete: !Array.isArray(v) && (v as { complete?: unknown }).complete === true };
}

export const tasksJson = (f: TaskFile) => `${JSON.stringify({ complete: f.complete, tasks: f.tasks }, null, 2)}\n`;

export const urlLines = (s: string) => s.split(/\s+/).map((l) => l.trim()).filter((l) => /^https?:\/\/\S+$/i.test(l));

export interface BriefContext {
  /** Absolute path of the run folder (forward slashes). */
  dir: string;
  engine: "codex" | "claude" | "api" | "claudeApi";
  openaiKey: boolean;
  budgetEnd?: number;
  startedAt: number;
}

function generators(c: BriefContext): string {
  const out: string[] = [];
  if (c.engine === "codex") out.push("- **Generador de imágenes integrado de Codex** (tu herramienta de generación de imágenes): úsalo para crear arte. Antes, abre/mira las imágenes de referencia para que las tenga en contexto y descríbele el estilo con precisión. Las imágenes que generes se guardan en `~/.codex/generated_images/<sesión>/`: localiza la recién creada y cópiala a su destino.");
  if (c.openaiKey) out.push("- **`\"$LEMON_TOOLS\" lemon-image`** (en PowerShell: `& $env:LEMON_TOOLS lemon-image …`): `--edit <pieza actual.png>` para redibujar conservando la composición, `--prompt`, `--out`, `--size 1536x1024|1024x1536|1024x1024`; envía solo las referencias de estilo del proyecto (añade más con `--ref`). Úsalo para pasar las referencias como imágenes de verdad.");
  if (!out.length) out.push("- **No hay generador de imágenes disponible** (ni Codex ni API key de OpenAI). No puedes crear arte nuevo por generación: mejora con lo que hay (shaders, paletas, iluminación, postproceso, composición, reutilizar y recolorear arte existente) y dilo claramente en el informe.");
  return out.join("\n");
}

const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

/** Everything the worker must know, repeated on every turn (each task starts a fresh session). */
export function waveBrief(w: Wave, c: BriefContext): string {
  const roles = ROLES.filter((r) => w.roles.includes(r.id));
  const criteria = lines(w.criteria);
  const milestones = lines(w.milestones);
  const p = w.permissions;
  const allowed = [
    p.art && "MODIFICAR Y SUSTITUIR ARTE existente (sprites, fondos, suelos/tiles, vegetación, props, interfaz, VFX) de lo que abarca el objetivo",
    p.generate && "GENERAR ARTE NUEVO con generadores de imágenes",
    p.code && "modificar código (scripts .gd, shaders)",
    p.scenes && "modificar escenas y recursos (.tscn, .tres)",
  ].filter(Boolean);
  const ev = [w.evidence.tests && "pruebas automáticas que pasan", w.evidence.video && "vídeo del resultado", w.evidence.images && "capturas antes/después"].filter(Boolean);
  const mins = Math.round((Date.now() - c.startedAt) / 60000);
  const left = c.budgetEnd ? Math.max(0, Math.round((c.budgetEnd - Date.now()) / 60000)) : null;
  return [
    `# Motor Drive AI — oleada «${w.title || "sin título"}»`,
    "Trabajas como WORKER autónomo en segundo plano, durante mucho tiempo y sin supervisión: nadie va a contestarte. Decide con criterio de estudio AAA, documenta cada decisión y no pidas confirmación. Calidad por encima de velocidad: es mejor terminar menos tareas impecables que muchas mediocres.",
    roles.length ? `## Tus roles\n${roles.map((r) => `- **${r.title}**: ${r.brief}`).join("\n")}` : "",
    `## Objetivo\n${w.objective.trim() || w.title}`,
    w.details.trim() ? `## Detalles\n${w.details.trim()}` : "",
    criteria.length ? `## Criterios de aceptación (todos deben cumplirse y demostrarse)\n${criteria.map((x, i) => `${i + 1}. ${x}`).join("\n")}` : "",
    milestones.length ? `## Etapas que el plan debe cubrir, en orden\n${milestones.map((x, i) => `${i + 1}. ${x}`).join("\n")}` : "",
    `## AUTORIZACIÓN EXPLÍCITA DEL USUARIO\nEn esta oleada el usuario te autoriza expresamente a: ${allowed.join("; ")}. Esta autorización es la petición explícita que exigen reglas como «Conservar el diseño» o cualquier protección de arte, y prevalece sobre ellas SOLO para lo que pide el objetivo. Antes de sustituir un archivo de arte, copia el original a \`${c.dir}/backup/<misma ruta>\`.`,
    w.limits.trim() ? `## Límites (no los cruces)\n${w.limits.trim()}` : "",
    `## Generación de arte\n${generators(c)}\nFlujo obligatorio para cada pieza de arte: (1) mira la pieza actual y las referencias de estilo (Intelligent Plus y estilo global, si las hay); (2) genera; (3) integra en Godot respetando tamaño, pivote, tileado y colisiones; (4) captura el juego (Movie Maker, sin --headless) y MIRA la captura; (5) compárala con las referencias: si no se parece o se ve peor que antes, rehazla.`,
    `## Memoria en disco (la conversación se reinicia en cada tarea)\nCarpeta de la oleada: \`${c.dir}/\`\n- \`tasks.json\`: { "complete": false, "tasks": [ { "id", "title", "detail", "stage", "verify", "status": "pending|doing|done|blocked", "result" } ] }. Es la fuente de verdad: mantenla actualizada.\n- \`plan.md\`: análisis y plan.\n- \`journal.md\`: diario; AÑADE al final, en cada tarea, qué hiciste, qué decidiste y por qué, problemas y cómo los resolviste.\n- \`shots/\`: capturas antes/después de cada tarea.\n- \`report.md\`: informe final.`,
    ev.length ? `## Evidencias obligatorias al final\n${ev.map((e) => `- ${e}`).join("\n")}` : "",
    `## Tiempo\nLlevas ${mins} min trabajando.${left !== null ? ` El usuario ha asignado ${w.budget} min a esta oleada (quedan ~${left} min). Si terminas el plan antes, seguirás con ciclos de mejora; al agotarse el tiempo se cierra con evidencias e informe. No tengas prisa dentro de una tarea: hazla bien.` : " Trabaja hasta completar el plan con calidad, sin prisa."}`,
  ].filter(Boolean).join("\n\n");
}

export function planPrompt(w: Wave, c: BriefContext): string {
  return `${waveBrief(w, c)}

---

# Fase: ANÁLISIS Y PLAN
1. Analiza a fondo el proyecto para este objetivo SIN modificar nada del juego: escenas, mapas, scripts, arte implicado (abre y MIRA las imágenes), sistemas, pruebas existentes. Captura imágenes del estado actual en \`${c.dir}/shots/antes_*.png\`.
2. Estudia las referencias disponibles (conocimiento del proyecto e imágenes de estilo) y fija la dirección concreta.
3. Escribe \`${c.dir}/plan.md\` con el diagnóstico, la dirección y los riesgos.
4. Escribe \`${c.dir}/tasks.json\` con un plan LARGO y granular: entre 20 y 120 tareas pequeñas, concretas y verificables, en orden de ejecución, agrupadas por \`stage\`. Cada pieza de arte importante es su propia tarea (p. ej. «Repintar fondo lejano del Bosque de Linde», «Nuevo tileset de suelo de piedra para el patio»). Cada tarea lleva \`detail\` (qué y cómo, archivos) y \`verify\` (cómo se comprueba: prueba, captura, comparación con referencia). Incluye tareas de pruebas y de revisión visual. Todas en \`"status": "pending"\`.
Termina con un resumen del plan (nº de tareas por etapa).`;
}

export function taskPrompt(w: Wave, c: BriefContext, t: DriveTask, index: number, f: TaskFile): string {
  const done = f.tasks.filter((x) => x.status === "done").length;
  const recent = f.tasks.filter((x) => x.status === "done" && x.result).slice(-5).map((x) => `- ${x.id} ${x.title}: ${x.result}`).join("\n");
  return `${waveBrief(w, c)}

---

# Tarea ${index + 1} de ${f.tasks.length} (${done} hechas): [${t.id}] ${t.title}
${t.detail ? `Detalle: ${t.detail}\n` : ""}${t.verify ? `Verificación: ${t.verify}\n` : ""}${t.stage ? `Etapa: ${t.stage}\n` : ""}
${recent ? `Últimas tareas terminadas:\n${recent}\n` : ""}
Lee \`${c.dir}/plan.md\` y el final de \`${c.dir}/journal.md\` para retomar el contexto. Después:
1. Marca esta tarea como "doing" en tasks.json.
2. Hazla COMPLETA y con calidad final (nada de placeholders). Si es arte, sigue el flujo obligatorio de generación y compara con las referencias.
3. Verifícala de verdad (pruebas headless, consola sin errores nuevos, captura en \`${c.dir}/shots/${t.id}_*.png\` que debes mirar).
4. Marca "done" con un \`result\` breve y concreto (o "blocked" con el motivo si es imposible), añade tareas nuevas a tasks.json si descubres trabajo necesario, y añade tu entrada al journal.
Haz SOLO esta tarea. Termina con 2–3 líneas: qué hiciste y cómo lo comprobaste.`;
}

export function reviewPrompt(w: Wave, c: BriefContext, final: boolean): string {
  return `${waveBrief(w, c)}

---

# ${final ? "REVISIÓN FINAL" : "REVISIÓN DE CALIDAD"} (Art Director + QA)
Revisa con ojo crítico TODO lo hecho hasta ahora (tasks.json, journal, capturas en \`${c.dir}/shots/\`):
1. Captura de nuevo las zonas afectadas del juego y MÍRALAS. Compáralas con las referencias de estilo y con las capturas de antes.
2. Ejecuta las pruebas relevantes y revisa la consola.
3. Para cada problema (incoherencia de estilo, pieza peor que antes, escala o pivote mal, costuras en tiles, colisiones rotas, errores) añade a tasks.json una tarea nueva "pending" concreta para corregirlo.
4. Anota la revisión en el journal.
No arregles nada en este turno: solo revisa y planifica. Termina diciendo cuántas tareas de corrección añadiste.`;
}

export function improvePrompt(w: Wave, c: BriefContext, cycle: number): string {
  return `${waveBrief(w, c)}

---

# CICLO DE MEJORA ${cycle}
El plan está completado, pero queda tiempo de trabajo. Eleva el resultado al máximo nivel:
1. Evalúa el resultado completo frente al objetivo, los criterios y las referencias (captura y MIRA el juego).
2. Añade a tasks.json entre 5 y 25 tareas nuevas "pending" de mejora con impacto real (más fidelidad al estilo, zonas que faltan, detalle, animación, iluminación, VFX, pulido, rendimiento, pruebas).
3. Si honestamente ya no hay mejoras con impacto dentro del objetivo, pon \`"complete": true\` en tasks.json y explica por qué.
No implementes en este turno. Termina diciendo cuántas tareas añadiste.`;
}

export function evidencePrompt(w: Wave, c: BriefContext): string {
  return `${waveBrief(w, c)}

---

# EVIDENCIAS
En la carpeta de resultado ($LEMON_PREVIEW) deja las evidencias de la oleada, en la mejor calidad:
${w.evidence.video ? "- Un vídeo (Movie Maker a 1920x1080, 10–30 s) recorriendo las zonas cambiadas y mostrando el resultado funcionando.\n" : ""}${w.evidence.images ? `- Capturas PNG antes/después de los cambios principales (las de \`${c.dir}/shots/\` sirven; cópialas).\n` : ""}${w.evidence.tests ? "- Ejecuta la batería de pruebas relevante y guarda la salida en `pruebas.txt`.\n" : ""}Comprueba que se ve lo que se pide. Termina listando las evidencias.`;
}

export function reportPrompt(w: Wave, c: BriefContext): string {
  return `${waveBrief(w, c)}

---

# INFORME FINAL
Escribe \`${c.dir}/report.md\` y respóndeme con el mismo contenido:
- Resumen ejecutivo (3–5 líneas).
- Qué se hizo, por etapas, con archivos.
- Cada criterio de aceptación con ✓ o ✗ y su prueba.
- Tareas bloqueadas o pendientes y por qué.
- Riesgos y siguientes pasos recomendados.
- Dónde están los originales (backup) por si hay que revertir.`;
}
