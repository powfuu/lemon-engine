import { invoke } from "@tauri-apps/api/core";

/** A Godot project found by the library scan (see src-tauri/src/commands/library.rs). */
export interface LibraryItem {
  path: string;
  name: string;
  /** data: URL of the project icon, when it has a supported one. */
  icon: string | null;
  version: string | null;
  /** Unix seconds. */
  created: number;
  modified: number;
  branch: string | null;
}

export const library = {
  scan: (roots: string[]) => invoke<LibraryItem[]>("library_scan", { roots }),
  create: (parent: string, name: string) => invoke<string>("project_create", { parent, name }),
};
