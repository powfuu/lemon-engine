import type { DragEvent } from "react";
import { toast } from "../../stores/toastStore";
import { useUi } from "../../stores/uiStore";
import { useChats } from "../chat/chatStore";
import { ensureThread } from "../chat/activeThread";
import { dataUrl, loadImage, type Asset } from "./assets";
import { fs } from "../../services/workspace";

import { MAX_IMAGES, prepareUploads, prepareAgent, type Transfer } from "./attachments";
import { mediaKind } from "./media";
export type { Transfer } from "./attachments";

const type = "application/x-lemon-media";
let current: Transfer | undefined;

export function projectFile(root: string, a: Pick<Asset, "path" | "size">): Transfer {
  const image = /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(a.path);
  return { name: a.path.split("/").pop()!, path: a.path, image, size: a.size,
    read: async () => image ? dataUrl(root, a.path) : "data:application/octet-stream;base64," + await fs.readBase64({ game: root, studio: null }, a.path) };
}

export function startDrag(e: DragEvent, item: Transfer) {
  e.dataTransfer.clearData();
  e.dataTransfer.setData(type, "copy");
  e.dataTransfer.effectAllowed = "copy";
  current = item;
  e.stopPropagation();
  window.addEventListener("dragend", endDrag, { once: true });
}
export function endDrag() {
  current = undefined;
  document.querySelectorAll(".lemon-drop").forEach((el) => el.classList.remove("lemon-drop"));
}
export function internal(e: DragEvent) {
  return e.dataTransfer.types.includes(type) ? current : undefined;
}
export function imageDrag(src: string, name = "imagen." + (src.match(/^data:image\/(png|jpeg|webp|gif)/)?.[1] ?? "png")) {
  return { draggable: true, onDragStart: (e: DragEvent) => startDrag(e, { name, image: true, read: async () => src }), onDragEnd: endDrag };
}

export function local(file: File): Transfer {
  if (/\.gif$/i.test(file.name) && file.type !== "image/gif") file = new File([file], file.name, { type: "image/gif" });
  const image = file.type.startsWith("image/") || (!file.type && mediaKind(file.name) === "image");
  return { name: file.name, size: file.size, image,
    read: () => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    }) };
}

export function dropZone(accept: (items: Transfer[]) => Promise<void>) {
  const matches = (e: DragEvent) => internal(e) || e.dataTransfer.types.includes("Files");
  return {
    onDragOver(e: DragEvent) {
      if (!matches(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      e.currentTarget.classList.add("lemon-drop");
    },
    onDragLeave(e: DragEvent) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) e.currentTarget.classList.remove("lemon-drop");
    },
    onDrop(e: DragEvent) {
      e.currentTarget.classList.remove("lemon-drop");
      if (!matches(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const item = internal(e);
      const items = item ? [item] : Array.from(e.dataTransfer.files, local);
      endDrag();
      if (!items.length) return toast({ kind: "info", title: "Suelta archivos individuales" });
      void accept(items).catch((err) => toast({ kind: "error", title: "No se pudo adjuntar", detail: String(err) }));
    },
  };
}

export async function toAgent(items: Transfer[], id = ensureThread()) {
  if (!id) throw new Error("Abre un proyecto primero");
  const root = useChats.getState().threads[id]?.projectId;
  if (!root) throw new Error("Abre un proyecto primero");
  const staged: Transfer[] = [];
  for (const item of items) {
    if (item.path || item.text || (item.image && !/\.gif$/i.test(item.name))) {
      staged.push(item);
      continue;
    }
    const src = await item.read();
    const [upload] = await prepareUploads([{ ...item, read: async () => src }], 0);
    const name = item.name.split(/[\\/]/).pop()!.replace(/[^\p{L}\p{N} ()._-]/gu, "_");
    const path = ".godot/lemon-attachments/" + crypto.randomUUID() + "-" + name;
    await fs.writeBase64({ game: root, studio: null }, path, upload!.base64, "");
    const mime = /^data:([^;,]+)/i.exec(src)?.[1] ?? "application/octet-stream";
    staged.push({ ...item, path, read: async () => `data:${mime};base64,${upload!.base64}` });
  }
  const vision = (list: string[]) => list.filter((url) => !url.startsWith("media:")).length;
  const already = vision(useChats.getState().drafts[id]?.images ?? []);
  const { text, images } = await prepareAgent(staged, already);
  // Recheck after asynchronous reads in case the draft changed during the drop.
  const chats = useChats.getState();
  if (!chats.threads[id]) throw new Error("La conversación ya no existe");
  const draft = chats.drafts[id]?.images ?? [];
  if (vision(draft) + vision(images) > MAX_IMAGES) throw new Error("Máximo 4 imágenes por mensaje");
  if (draft.length + images.length > 10) throw new Error("Máximo 10 archivos por mensaje");
  chats.addToComposer(id, text, images);
  useUi.getState().set({ viewportMax: false });
}

async function png(root: string, path: string) {
  const img = await loadImage(root, path);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext("2d")!.drawImage(img, 0, 0);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Imagen no válida")), "image/png"));
}

export async function copyAsset(root: string, item: Transfer) {
  if (!item.path) return;
  if (item.image) {
    // WebKit requires write() in the original click, before the asynchronous decode.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png(root, item.path) })]);
  } else await navigator.clipboard.writeText("res://" + item.path);
  toast({ kind: "success", title: item.image ? "Imagen copiada" : "Ruta copiada" });
}
