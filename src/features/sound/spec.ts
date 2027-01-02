/** Pure types + logic for the Sounds tab. No tauri/zustand imports → unit-testable under node.
 *  The store (sound.ts) and UI build on these. */

export interface LoopPoints { start: number; end: number }

export interface SoundMeta {
  title: string;
  /** Audio filename inside the sound's folder, e.g. "audio.wav". */
  file: string;
  /** Game part this track is assigned to, if any (menu, nivel, …). */
  part?: string;
  /** Seamless-loop points (intro before `start`, body `start`→`end`). */
  loop?: LoopPoints;
}

export interface SoundEntry {
  slug: string;
  meta: SoundMeta;
  /** Size of the audio file in bytes. Lets the poller notice when the agent finally
   *  writes (or rewrites) the audio, even though `meta` is unchanged. */
  bytes?: number;
}

/** CenterDoc kind under which the Sounds tab is registered (see stores/uiStore.ts). */
export const SOUND_DOC_KIND = "sound" as const;

export const soundDir = (slug: string) => `.lemon/sounds/${slug}`;
export const keyOf = (root: string, slug: string) => `${root}::${slug}`;

const kebab = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** kebab-case slug unique against `existing`. */
export function soundSlug(name: string, existing: readonly string[]): string {
  const base = kebab(name) || "sonido";
  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

const loopOf = (v: unknown): LoopPoints | undefined => {
  if (!v || typeof v !== "object") return undefined;
  const { start, end } = v as Record<string, unknown>;
  return typeof start === "number" && typeof end === "number" ? { start, end } : undefined;
};

/** Coerce a parsed sound.json into a SoundMeta with sane defaults. */
export function parseMeta(raw: unknown): SoundMeta {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    title: typeof o.title === "string" ? o.title : "",
    file: typeof o.file === "string" ? o.file : "audio.wav",
    part: typeof o.part === "string" ? o.part : undefined,
    loop: loopOf(o.loop),
  };
}

/** Set the loop points, or clear them with `start = null`. Returns a new meta. */
export function withLoop(meta: SoundMeta, start: number | null, end?: number): SoundMeta {
  if (start === null || end === undefined) {
    const { loop: _drop, ...rest } = meta;
    return rest;
  }
  return { ...meta, loop: { start, end } };
}

/** Prompt handed to the sound agent when a track is created with a description. */
export function createSoundPrompt(slug: string, title: string, description: string, refs: readonly string[] = []): string {
  const ref = refs.length
    ? `\nReferencias de sonido en ${soundDir(slug)}/refs/ (${refs.join(", ")}): analízalas (con ffprobe/python) y úsalas como guía de estilo, tempo e instrumentación.`
    : "";
  return (
    `Crea la pista de audio «${title}» (slug ${slug}). ${description}${ref}\n` +
    `Genera el audio escribiendo y ejecutando un script, y guárdalo en ${soundDir(slug)}/audio.wav. ` +
    `Si lleva bucle, actualiza ${soundDir(slug)}/sound.json con los puntos de loop.`
  );
}

/** Prompt when the user sends a trimmed segment back to be re-made. */
export function modifySegmentPrompt(slug: string, from: number, to: number, description: string): string {
  return (
    `En la pista ${slug}, modifica el tramo de ${from.toFixed(2)}s a ${to.toFixed(2)}s: ${description}\n` +
    `Vuelve a escribir ${soundDir(slug)}/audio.wav con el cambio aplicado.`
  );
}
