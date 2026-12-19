import { invoke } from "@tauri-apps/api/core";
import { Save, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useUi } from "../../stores/uiStore";
import { toast } from "../../stores/toastStore";
import { notifyProjectChange } from "../../services/projectChanges";
import { confirmDialog } from "../ui/ConfirmDialog";
import { ContextMenu, type MenuItem } from "../ui/ContextMenu";

async function saveCopy(root: string, path: string) {
  try {
    const destination = await invoke<string | null>("fs_save_copy", { roots: { game: root, studio: null }, path });
    if (destination) toast({ kind: "success", title: "Copia guardada", detail: destination });
  } catch (e) {
    toast({ kind: "error", title: "No se pudo guardar la copia", detail: String(e) });
  }
}

export async function trashFile(root: string, path: string, references: string[] = []) {
  const warning = references.length ? `\nSe usa en ${references.length} archivo(s). Las referencias pueden romperse.` : "";
  if (!await confirmDialog({ title: "Mover a la papelera", message: `¿Eliminar «${path}» del proyecto?${warning}`, okLabel: "Eliminar", danger: true })) return;
  try {
    await invoke("fs_trash_file", { roots: { game: root, studio: null }, path });
    useUi.getState().closeDoc("file:" + path);
    notifyProjectChange(root);
    toast({ kind: "success", title: "Archivo movido a la papelera", detail: path });
  } catch (e) {
    toast({ kind: "error", title: "No se pudo eliminar", detail: String(e) });
  }
}

export function FileActions({ root, path, references, actions = [], children }: { actions?: MenuItem[]; root: string; path: string; references?: string[]; children: ReactNode }) {
  if (/^(?:\.git|\.godot)(?:\/|$)|^project\.godot$/i.test(path)) return children;
  return <ContextMenu items={[
    ...actions,
    { icon: Save, label: "Guardar como…", onSelect: () => void saveCopy(root, path) },
    { icon: Trash2, label: "Eliminar archivo", danger: true, onSelect: () => void trashFile(root, path, references) },
  ]}>{children}</ContextMenu>;
}
