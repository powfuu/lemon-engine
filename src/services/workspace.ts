import { Channel, invoke } from "@tauri-apps/api/core";

/** Roots the agent may touch. Paths are relative to `game`, or `@studio/…` for `studio`. */
export interface Roots {
  game: string | null;
  studio: string | null;
}

export interface FsEntry { name: string; path: string; dir: boolean; size: number }
export interface FsHit { path: string; line: number; text: string }
export interface ExecResult { code: number | null; timed_out: boolean; killed: boolean; output: string }
export interface Change { status: string; path: string }

export const fs = {
  list: (roots: Roots, path: string) => invoke<FsEntry[]>("fs_list", { roots, path }),
  tree: (roots: Roots, path: string, max: number) => invoke<string[]>("fs_tree", { roots, path, max }),
  read: (roots: Roots, path: string) => invoke<{ text: string; version: string }>("fs_read", { roots, path }),
  write: (roots: Roots, path: string, text: string, expectVersion?: string) => invoke<string>("fs_write", { roots, path, text, expectVersion: expectVersion ?? null }),
  edit: (roots: Roots, path: string, old: string, neu: string, replaceAll: boolean, expectVersion?: string) =>
    invoke<string>("fs_edit", { roots, path, old, new: neu, replaceAll, expectVersion: expectVersion ?? null }),
  remove: (roots: Roots, path: string, expectVersion?: string) => invoke<void>("fs_delete", { roots, path, expectVersion: expectVersion ?? null }),
  search: (roots: Roots, path: string, query: string, max: number) => invoke<FsHit[]>("fs_search", { roots, path, query, max }),
  readBase64: (roots: Roots, path: string) => invoke<string>("fs_read_base64", { roots, path }),
  writeBase64: (roots: Roots, path: string, b64: string, expectVersion?: string) => invoke<string>("fs_write_base64", { roots, path, b64, expectVersion: expectVersion ?? null }),
  isGodot: (root: string) => invoke<boolean>("project_is_godot", { root }),
};

export const exec = {
  run: (roots: Roots, cwd: string, command: string, timeoutSecs: number, runId: string, envGodot: string | null, onOut: (chunk: string) => void) => {
    const ch = new Channel<string>();
    ch.onmessage = onOut;
    return invoke<ExecResult>("agent_exec", { roots, cwd, command, timeoutSecs, runId, envGodot, onOut: ch });
  },
  kill: (runId: string) => invoke<void>("agent_kill", { runId }),
};

/** Tree-sha snapshots used to undo an agent turn (src-tauri/src/git/checkpoint.rs). */
export const checkpoint = {
  snapshot: (repo: string) => invoke<string>("git_checkpoint", { repo }),
  changes: (repo: string, before: string, after: string) => invoke<Change[]>("git_checkpoint_changes", { repo, before, after }),
  restore: (repo: string, before: string, changes: Change[]) => invoke<void>("git_checkpoint_restore", { repo, before, changes }),
};

export const godot = {
  detect: (configured: string) => invoke<{ path: string; version: string }>("godot_detect", { configured }),
};
