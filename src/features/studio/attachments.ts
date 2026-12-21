import { mediaKind, mediaUrl, type MediaKind } from "./media.ts";

export interface Transfer {
  name: string;
  read: () => Promise<string>;
  path?: string;
  image: boolean;
  size?: number;
  text?: string;
}

export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGES = 4;
export type Upload = { name: string; base64: string };

export async function prepareUploads(items: Transfer[], existing: number): Promise<Upload[]> {
  if (existing + items.length > 10) throw new Error("Máximo 10 archivos por mensaje");
  const files: Upload[] = [];
  for (const item of items) {
    if (item.text) throw new Error("Arrastra el mensaje al agente o selecciona un archivo");
    if ((item.size ?? 0) > MAX_BYTES) throw new Error(item.name + " supera 10 MB");
    const src = await item.read();
    const base64 = src.split(",")[1];
    if (!base64 || !src.startsWith("data:") || base64.length > Math.ceil(MAX_BYTES / 3) * 4) {
      throw new Error("Adjunto vacío o demasiado grande");
    }
    files.push({ name: item.name, base64 });
  }
  return files;
}

function previewKind(item: Transfer): MediaKind {
  return item.image ? "image" : mediaKind(item.path || item.name);
}

export async function prepareAgent(items: Transfer[], existing: number) {
  const refs: string[] = [];
  const images: string[] = [];
  const vision = () => images.filter((url) => !url.startsWith("media:")).length;
  for (const item of items) {
    if (item.text) { refs.push(item.text); continue; }
    if (item.path) refs.push("res://" + item.path);
    const kind = previewKind(item);
    // Videos, audio and other files stay on disk. The chat keeps a short preview.
    if (item.path && kind !== "image") {
      if (images.length >= 10) throw new Error("Máximo 10 archivos por mensaje");
      images.push(mediaUrl(kind, item.path));
      continue;
    }
    if (!item.image) {
      if (!item.path) throw new Error("Importa el archivo en Assets antes de referenciarlo en el chat");
      continue;
    }
    if ((item.size ?? 0) > MAX_BYTES) {
      if (item.path) continue;
      throw new Error("Máximo 10 MB por imagen");
    }
    if (existing + vision() >= MAX_IMAGES) throw new Error("Máximo 4 imágenes por mensaje");
    images.push(await item.read());
  }
  return { text: refs.join("\n"), images };
}
