import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { isTauri, isWindows } from "../../lib/platform";
import { webBase } from "../godot/urls";
import { fs } from "../../services/workspace";

export type AssetKind = "sprite" | "animation" | "background" | "tileset" | "ui" | "audio" | "font" | "scene";
export interface Asset { path: string; kind: AssetKind; size: number; width: number | null; height: number | null; usedBy: string[] }

export const KIND_LABEL: Record<AssetKind, string> = {
  sprite: "Sprites", animation: "Animaciones", background: "Fondos", tileset: "Tilesets", ui: "UI", audio: "Audio", font: "Fuentes", scene: "Escenas",
};

/** Asset index of the open project (src-tauri/src/commands/assets.rs). */
export const useAssets = create<{ root: string | null; items: Asset[]; loading: boolean; load: (root: string) => Promise<void> }>()((set) => ({
  root: null,
  items: [],
  loading: false,
  load: async (root) => {
    set({ loading: true, root });
    try {
      set({ items: await invoke<Asset[]>("assets_index", { root }) });
    } finally {
      set({ loading: false });
    }
  },
}));

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp", gif: "image/gif" };
let version = 0;
const projectRoots = new Map<string, Promise<number>>();

const rel = (path: string) => path.replace(/^res:\/\//, "");

/**
 * URL for a project file served by Lemon's scoped project protocol. This works for projects on any
 * Windows drive without granting the WebView broad filesystem access.
 */
export async function assetUrl(root: string, path: string): Promise<string> {
  if (!isTauri) return "";
  let project = projectRoots.get(root);
  if (!project) {
    project = invoke<number>("web_root_register", { root });
    projectRoots.set(root, project);
    project.catch(() => projectRoots.delete(root));
  }
  const index = await project;
  const file = rel(path).split(/[\\/]/).map(encodeURIComponent).join("/");
  return `${webBase(isWindows)}p/${index}/${file}?v=${version}`;
}

/** Same file as a data: URL (fallback when the asset protocol can't serve it). */
export async function dataUrl(root: string, path: string): Promise<string> {
  const r = rel(path);
  const mime = MIME[r.split(".").pop()!.toLowerCase()] ?? "image/png";
  return `data:${mime};base64,${await fs.readBase64({ game: root, studio: null }, r)}`;
}

export const imageUrl = async (root: string, path: string) => {
  const url = await assetUrl(root, path).catch(() => "");
  return url || dataUrl(root, path);
};

const imgs = new Map<string, Promise<HTMLImageElement>>();
const load = (src: string, cors: boolean) =>
  new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    if (cors) i.crossOrigin = "anonymous"; // readable pixels for canvas work
    i.decoding = "async";
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });

/** Decoded image usable on canvases (pixels readable); asset protocol first, base64 fallback. */
export function loadImage(root: string, path: string): Promise<HTMLImageElement> {
  const key = `${root}::${rel(path)}::${version}`;
  let p = imgs.get(key);
  if (!p) {
    p = assetUrl(root, path).then((url) => {
      if (!url) throw new Error("Protocolo de archivos no disponible");
      return load(url, true);
    }).catch(() => dataUrl(root, path).then((u) => load(u, false)));
    p.catch(() => imgs.delete(key));
    imgs.set(key, p);
  }
  return p;
}

/** Drops cached images after files changed on disk. */
export const invalidateImages = () => { version++; imgs.clear(); };

export const fmtSize = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
