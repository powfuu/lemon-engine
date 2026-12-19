import { openPath } from "@tauri-apps/plugin-opener";

/** Opens a repo file with the OS default app (Godot, image viewer, text editor…). */
export const openFile = (repo: string, file: string) => openPath(`${repo.replace(/[\\/]+$/, "")}/${file}`).catch(() => undefined);
