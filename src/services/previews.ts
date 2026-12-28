import { invoke } from "@tauri-apps/api/core";

export interface PreviewMedia { name: string; kind: "video" | "image"; bytes: number }
export interface Preview { dir: string; media: PreviewMedia[]; files: string[]; errors: string[] }

/** Agent result previews (src-tauri/src/commands/previews.rs): one folder per turn, outside the project. */
export const previews = {
  prepare: (root: string, thread: string, turn: string) => invoke<string>("preview_prepare", { root, thread, turn }),
  collect: (root: string, dir: string) => invoke<Preview>("preview_collect", { root, dir }),
  read: (root: string, dir: string, name: string) => invoke<ArrayBuffer>("preview_read", { root, dir, name }),
  import: (root: string, dir: string) => invoke<string[]>("preview_import", { root, dir }),
  reveal: (root: string, dir: string) => invoke<void>("preview_reveal", { root, dir }),
};
