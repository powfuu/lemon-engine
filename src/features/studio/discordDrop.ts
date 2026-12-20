import type { DragEvent } from "react";
import { fs } from "../../services/workspace";
import { toast } from "../../stores/toastStore";
import { useUi } from "../../stores/uiStore";
import { useAssets } from "./assets";
import { discordImageName, importDest, uniqueName } from "./importAssets";

import { internal, endDrag, type Transfer } from "./transfers";

export function isDiscordDrag(event: DragEvent) {
  const item = internal(event);
  return !!item && !item.path && !item.text;
}

async function save(root: string, image: Transfer) {
  const src = await image.read();
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,/i.exec(src);
  if (!match) throw new Error("No se pudo leer el adjunto");
  const ext = /\.(wav|mp3|ogg|ttf|otf|woff2?|mp4|webm|ogv)$/i.exec(image.name)?.[1];
  if (!image.image && !ext) throw new Error("Formato no compatible. Usa imagen, vídeo, audio o fuente");
  const name = image.image ? discordImageName(image.name, src.slice(match[0].length).startsWith("R0lGOD") ? "image/gif" : match[1]!) : discordImageName(image.name, "image/png").slice(0, -3) + ext;
  const roots = { game: root, studio: null };
  const top = (await fs.list(roots, "")).map((entry) => entry.name);
  const dest = importDest(top);
  const taken = top.includes(dest) ? (await fs.list(roots, dest)).map((entry) => entry.name) : [];
  const path = dest + "/" + uniqueName(name, taken);
  await fs.writeBase64(roots, path, src.slice(match[0].length), "");
  toast({ kind: "success", title: "Archivo añadido al proyecto", detail: path });
  await useAssets.getState().load(root).catch(() => toast({ kind: "info", title: "Actualiza Assets para ver el archivo" }));
}

export function dropDiscord(event: DragEvent, root: string) {
  const image = internal(event);
  if (!image || image.path || image.text) return;
  event.preventDefault();
  event.stopPropagation();
  endDrag();
  useUi.getState().openDoc({ kind: "assets" });
  void save(root, image).catch((e) => toast({ kind: "error", title: "No se pudo importar el archivo", detail: String(e) }));
}

export function discordTarget(root: string) {
  return {
    onDragOver(event: DragEvent) {
      if (!isDiscordDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      event.currentTarget.classList.add("outline-accent", "outline-1", "-outline-offset-2");
    },
    onDragLeave(event: DragEvent) {
      event.currentTarget.classList.remove("outline-accent", "outline-1", "-outline-offset-2");
    },
    onDrop(event: DragEvent) {
      event.currentTarget.classList.remove("outline-accent", "outline-1", "-outline-offset-2");
      dropDiscord(event, root);
    },
  };
}
