import type { DragEvent } from "react";
import { fs } from "../../services/workspace";
import { toast } from "../../stores/toastStore";
import { useUi } from "../../stores/uiStore";
import { useAssets } from "./assets";
import { discordImageName, importDest, uniqueName } from "./importAssets";

// Keep the signed URL and image bytes out of the system drag payload.
const type = "application/x-lemon-discord-image";
let drag: { name: string; src: string } | undefined;

export function startDiscordDrag(event: DragEvent, name: string, src: string) {
  event.dataTransfer.clearData();
  event.dataTransfer.setData(type, "image");
  event.dataTransfer.effectAllowed = "copy";
  drag = { name, src };
}

export function endDiscordDrag() { drag = undefined; }
export function isDiscordDrag(event: DragEvent) {
  return !!drag && Array.from(event.dataTransfer.types).includes(type);
}

async function save(root: string, image: NonNullable<typeof drag>) {
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,/i.exec(image.src);
  if (!match) throw new Error("No se pudo leer la imagen de Discord");
  const name = discordImageName(image.name, match[1]!);
  const roots = { game: root, studio: null };
  const top = (await fs.list(roots, "")).map((entry) => entry.name);
  const dest = importDest(top);
  const taken = top.includes(dest) ? (await fs.list(roots, dest)).map((entry) => entry.name) : [];
  const path = dest + "/" + uniqueName(name, taken);
  await fs.writeBase64(roots, path, image.src.slice(match[0].length), "");
  toast({ kind: "success", title: "Imagen añadida al proyecto", detail: path });
  await useAssets.getState().load(root).catch(() => toast({ kind: "info", title: "Actualiza Assets para ver la imagen" }));
}

export function dropDiscord(event: DragEvent, root: string) {
  if (!isDiscordDrag(event) || !drag) return;
  event.preventDefault();
  event.stopPropagation();
  const image = drag;
  endDiscordDrag();
  useUi.getState().openDoc({ kind: "assets" });
  void save(root, image).catch((e) => toast({ kind: "error", title: "No se pudo importar la imagen", detail: String(e) }));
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
