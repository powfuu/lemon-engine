/** 3D tab: shapes shared with lemon3d (src-tauri/resources/lemon3d) and the pure logic around them. */
export type ModelKind = "character" | "prop" | "environment";
export type ParamValue = number | string | boolean;
export interface Param { name: string; type: "num" | "int" | "color" | "bool" | "choice"; label: string; value: ParamValue; default: ParamValue; min?: number; max?: number; step?: number; options?: string[] }
export interface Issue { level: "error" | "warning" | "info"; code: string; message: string; fix: string }
export interface Material3D { name: string; kind: "toon" | "flat" | "ink" | "image" | "base"; color: string; shade: string }
export interface Clip { name: string; seconds: number; loop: boolean }
export interface Report {
  ok: boolean;
  slug: string;
  error?: string;
  line?: number | null;
  code?: string;
  trace?: string;
  kind?: ModelKind;
  params?: Param[];
  stats?: { triangles: number; size: [number, number, number] };
  issues?: Issue[];
  clips?: Clip[];
  materials?: Material3D[];
  compare?: { view: string; match?: number; zones?: string[]; colors?: string[]; error?: string }[];
  files?: string[];
  seconds?: number;
}
export interface SheetInfo { size: number; columns: number; pixel: boolean; foot: number; animations: { name: string; row: number; frames: number; fps: number; loop: boolean }[] }
export interface ModelEntry { slug: string; source: number; built: number; files: string[]; refs: string[]; placed: boolean }

export const KINDS: Record<ModelKind, string> = { character: "Personaje", prop: "Objeto", environment: "Entorno" };
export const VIEWS = { front: "Frente", side: "Lado", back: "Espalda", three: "3/4" } as const;
export type RefView = keyof typeof VIEWS;

/** Something of the project a model can start from (`base`) or be guided by (`image`). `slug`: a model of this tab. */
export interface Source3D { path: string; label: string; slug?: string; thumb?: string; base: boolean; image: boolean }

const IMAGE = /\.(png|jpe?g|webp)$/i;
const MODEL = /\.(glb|gltf|fbx|obj|blend)$/i;

/** Project files and models of this tab offered in the pickers: models first, then 3D files, then images. */
export function sources(files: readonly string[], models: readonly Pick<ModelEntry, "slug" | "files">[]): Source3D[] {
  const own = new Set(models.map((m) => m.slug));
  const label = (f: string) => f.split("/").pop()!.replace(/\.[^.]+$/, "");
  // What this tab generated is offered once, as its model, not again as a file.
  const rest = files.filter((f) => !f.startsWith("models3d/") && !(f.startsWith("assets/models/") && own.has(f.split("/")[2] ?? "")));
  return [
    ...models.map((m) => { const thumb = m.files.includes("views.png") ? `${outDir(m.slug)}/views.png` : undefined; return { path: thumb ?? modelDir(m.slug), label: m.slug, slug: m.slug, thumb, base: true, image: !!thumb }; }),
    ...rest.filter((f) => MODEL.test(f)).map((f) => ({ path: f, label: label(f), base: true, image: false })),
    ...rest.filter((f) => IMAGE.test(f)).map((f) => ({ path: f, label: label(f), thumb: f, base: true, image: true })),
  ];
}

export const modelDir = (slug: string) => `models3d/${slug}`;
export const outDir = (slug: string) => `.lemon/3d/${slug}`;

/** Folder name for a model: valid for the CLI, Godot and every OS; never one already taken. */
export function modelSlug(name: string, taken: readonly string[] = []): string {
  const base = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "modelo";
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** The sources changed after the last build. */
export const isStale = (m: Pick<ModelEntry, "source" | "built">) => m.source > m.built;

/** params.json with only what differs from the model's defaults. */
export function overrides(params: readonly Param[], name: string, value: ParamValue): Record<string, ParamValue> {
  return Object.fromEntries(params.map((p) => [p.name, p.name === name ? value : p.value] as const).filter(([k, v]) => v !== params.find((p) => p.name === k)!.default));
}

const pyString = (s: string) => JSON.stringify(s.replace(/[\r\n]+/g, " "));

/** First model.py: something visible at once, which the AI then replaces. */
export function starter(kind: ModelKind, name: string): string {
  if (kind === "character") return `from lemon3d import *

PARAMS = {
    "altura": num(1.68, 0.6, 2.4, "Altura (m)"),
    "cabezas": num(6.6, 2.2, 8.5, "Cabezas de alto"),
    "pelo": color("#3a2a24", "Pelo"),
    "ropa": color("#4a6a8a", "Ropa"),
}


def build(p):
    c = Character(${pyString(name)}, height=p.altura, heads=p.cabezas)
    c.body().face().hair("short", color=p.pelo)
    c.top(p.ropa).pants("#3a3a44").boots()
    return c.animate("idle", "walk", "run")
`;
  if (kind === "environment") return `from lemon3d import *

KIND = "environment"
PARAMS = {
    "suelo": num(8, 2, 40, "Lado del suelo (m)"),
    "hierba": color("#6f9a4c", "Hierba"),
    "arboles": integer(4, 0, 30, "Árboles"),
}


def build(p):
    box((p.suelo, p.suelo, 0.2), (0, 0, -0.1), p.hierba)
    if p.arboles:
        scatter(tree(3), p.arboles, (p.suelo - 2, p.suelo - 2), seed=3, avoid=1)
`;
  return `from lemon3d import *

KIND = "prop"
PARAMS = {
    "lado": num(0.8, 0.2, 3, "Lado (m)"),
    "madera": color("#9a6b3f", "Madera"),
}


def build(p):
    box((p.lado, p.lado, p.lado), (0, 0, p.lado / 2), p.madera, bevel=0.03)
`;
}

/** model.py that loads a project asset as it is, ready to be changed. */
export function starterFrom(path: string): string {
  const image = IMAGE.test(path);
  return `from lemon3d import *

PARAMS = {
    ${image ? '"alto": num(1, 0.1, 5, "Alto (m)")' : '"escala": num(1, 0.1, 5, "Escala")'},
}


def build(p):
    b = base(${pyString(`res://${path}`)}${image ? ", height=p.alto" : ""})
    return b${image ? "" : ".scale(p.escala)"}
`;
}

/** A 3D file cannot be looked at like an image: the AI is told how to open it. */
export const isModelFile = (f: string) => MODEL.test(f);
/** 3D files that work on their own as a reference (a .gltf needs its .bin and textures next to it). */
export const REF_MODEL = /\.(glb|fbx|obj|blend)$/i;

const refs3d = (slug: string, refs: readonly string[]) => refs.filter(isModelFile).map((r) => ` \`${r}\` es un modelo 3D: ábrelo con \`lemon-3d look ${slug} ${r}\` y mira sus vistas antes de modelar. Si es una persona de pie, es el cuerpo y la cara del personaje: empieza por \`Character(...).body_from("refs/${r}")\` (sección «Cuerpo a partir de un modelo») y ponle encima el pelo, la ropa y el resto; no modeles otro cuerpo.`).join("");
const refsNote = (slug: string, refs: readonly string[]) => (refs.length ? `Referencias en \`${modelDir(slug)}/refs/\`: ${refs.join(", ")}. Míralas antes de modelar; son una guía, no parte del modelo.${refs.some((r) => /^(front|side|back|three)\./.test(r)) ? " Fíjate en compare.png tras cada construcción." : ""}${refs3d(slug, refs)}` : "");

/** Finish every model must have without the user asking for it. */
const QUALITY = "Acabado por defecto: sigue «Nivel de acabado» de la guía. Haz el inventario de piezas antes de escribir código, modela cada una con volumen propio (nada de una superficie lisa con el dibujo pegado) y cuida silueta, cara, pelo por mechones, bordes con grosor, cierres, costuras y pliegues. No termines con avisos pendientes; al acabar, di en una frase qué coincide menos con la referencia o el encargo.";

/** First message of a chat that modifies an existing asset. */
export function modifyPrompt(slug: string, name: string, from: Pick<Source3D, "path" | "slug">, description: string, refs: readonly string[]): string {
  return [
    from.slug
      ? `MODIFICA el modelo 3D «${from.slug}» para crear «${name}». \`${modelDir(slug)}/model.py\` ya es una copia suya: edítala y no toques \`${modelDir(from.slug)}\`.`
      : `MODIFICA el asset \`${from.path}\` para crear «${name}». \`${modelDir(slug)}/model.py\` ya lo carga con \`base()\`: cámbialo ahí y no toques el archivo original.`,
    !from.slug && IMAGE.test(from.path)
      ? "Es una imagen: conviértela en UN único modelo 3D completo con ese mismo diseño (forma, ropa y colores), que se vea bien desde cualquier ángulo. Si es una lámina con varias vistas, son el mismo personaje: úsalas juntas, nunca como opciones u orientaciones separadas. El recorte plano que hay ahora es solo el punto de partida. Sigue «Una imagen o lámina de personaje» en la guía y declara REFERENCE con sus vistas.\n\n" + QUALITY
      : "Usa ese mismo asset, no lo recrees: todo lo que no te pida cambiar debe quedar igual. Lee «Modificar un asset que ya existe» en la guía.",
    description.trim() || "Aplica lo que muestran las referencias.",
    refsNote(slug, refs),
  ].filter(Boolean).join("\n\n");
}

/** First message of a model's chat. */
export function createPrompt(slug: string, name: string, kind: ModelKind, description: string, refs: readonly string[]): string {
  return [
    `Crea el modelo 3D «${name}» (${KINDS[kind].toLowerCase()}) en \`${modelDir(slug)}/model.py\`. Ya hay un punto de partida: sustitúyelo.`,
    description.trim(),
    QUALITY,
    refsNote(slug, refs),
  ].filter(Boolean).join("\n\n");
}

/** Message that asks the model's chat to fix what the last build reported. */
export function fixPrompt(slug: string, r: Report): string {
  if (r.error) return `El modelo \`${slug}\` no se construye${r.line ? ` (model.py línea ${r.line})` : ""}: ${r.error}\nCorrígelo y vuelve a construirlo.`;
  return `Corrige estos avisos del modelo \`${slug}\` y vuelve a construirlo:\n${(r.issues ?? []).filter((i) => i.level !== "info").map((i) => `- ${i.message} → ${i.fix}`).join("\n")}`;
}
