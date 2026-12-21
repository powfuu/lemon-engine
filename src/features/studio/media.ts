/** How an attachment should be shown and sent. */
export type MediaKind = "image" | "video" | "audio" | "file";

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg|heic|heif)$/i;
const VIDEO = /\.(mp4|webm|mov|m4v|ogv)$/i;
const AUDIO = /\.(mp3|wav|ogg|m4a|flac)$/i;

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp", svg: "image/svg+xml", heic: "image/heic", heif: "image/heif",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", ogv: "video/ogg",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", flac: "audio/flac",
  pdf: "application/pdf", txt: "text/plain", json: "application/json", zip: "application/zip",
};

/** Image, video, audio, or a generic file. The mime wins when the name has no useful extension. */
export function mediaKind(name: string, mime = ""): MediaKind {
  const t = mime.toLowerCase();
  if (t.startsWith("image/") || IMAGE.test(name)) return "image";
  if (t.startsWith("video/") || VIDEO.test(name)) return "video";
  if (t.startsWith("audio/") || AUDIO.test(name)) return "audio";
  return "file";
}

export function mimeFor(name: string): string {
  return MIME[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

/** Short preview stored in the chat instead of the file bytes. `image` is a project path the model reads as a data URL at send time. */
export const mediaUrl = (kind: MediaKind, path: string) => `media:${kind}/${path}`;

export function parseMediaUrl(url: string): { kind: MediaKind; path: string } | null {
  const m = /^media:(image|video|audio|file)\/(.+)$/.exec(url);
  return m ? { kind: m[1] as MediaKind, path: m[2]! } : null;
}

/** Data URLs the model can actually see. Videos and files stay on disk. */
export const isModelImage = (url: string) => /^data:image\//i.test(url);
