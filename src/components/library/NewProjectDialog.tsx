import { useState } from "react";
import { useLibrary } from "../../features/library/libraryStore";
import { Modal } from "../ui/Modal";

export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const roots = useLibrary((s) => s.roots);
  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    await useLibrary.getState().createProject(name.trim());
    setBusy(false);
    onClose();
  };
  return (
    <Modal title="Nuevo proyecto" onClose={onClose} width={420}>
      <form className="flex flex-col gap-4 p-5" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <label className="flex flex-col gap-1.5 text-[12.5px] text-fg-2">
          Nombre del juego
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Mi juego"
            className="h-9 rounded-md bg-bg px-3 text-[13px] text-fg focus:outline-none focus:ring-1 focus:ring-accent"
          />
        </label>
        <p className="text-[11.5px] leading-relaxed text-muted">
          Se crea un proyecto Godot 4.3 con escena principal, preset de exportación Web y repositorio git{roots[0] ? <> en <span className="text-fg-2">{roots[0]}</span></> : ""}.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-8 rounded-md px-3 text-[12.5px] hover:bg-surface-2 bg-surface-2/60">Cancelar</button>
          <button type="submit" disabled={busy || !name.trim()} className="h-8 rounded-md btn-primary px-4 text-[12.5px] disabled:opacity-50">
            {busy ? "Creando…" : "Crear"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
