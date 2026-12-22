import { useEffect } from "react";
import { Modal } from "../../components/ui/Modal";
import { qrSvg } from "./qr";
import { pumpRemote, useRemote } from "./remote";

/** Keeps the phone in sync even when the QR dialog is closed. */
export function RemoteHost() {
  const on = useRemote((s) => s.session !== null);
  const dialog = useRemote((s) => s.openDialog);
  useEffect(() => {
    if (!on) return;
    let stop = false;
    let busy = false;
    const tick = async () => {
      if (stop || busy) return;
      busy = true;
      try { await pumpRemote(); }
      finally { busy = false; }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 400);
    return () => { stop = true; window.clearInterval(id); };
  }, [on]);
  return dialog ? <RemoteDialog /> : null;
}

const NO_URLS: string[] = [];

function RemoteDialog() {
  const urls = useRemote((s) => s.session?.urls) ?? NO_URLS;
  const reach = useRemote((s) => s.session?.reach ?? "");
  const error = useRemote((s) => s.error);
  const close = useRemote((s) => s.closeDialog);
  const stop = useRemote((s) => s.stop);
  const url = urls.find((u) => u.startsWith("https://")) ?? "";
  const code = (value: string) => { try { return value ? qrSvg(value) : ""; } catch { return ""; } };
  const svg = code(url);
  const note = url
    ? "Este código sirve en casa y fuera. El ordenador tiene que quedarse encendido. Desde el chat respondes al agente igual que aquí. Cancelar sesión corta el enlace."
    : reach === "pending"
      ? "Abriendo el enlace del móvil…"
      : "No pude abrir el enlace. Ciérralo y vuelve a abrir Control desde el móvil.";
  return (
    <Modal title="Control desde el móvil" width={440} onClose={close}>
      <div className="flex flex-col items-center gap-4 px-6 py-5">
        <p className="text-center text-[13px] text-fg-2">{note}</p>
        {svg ? (
          <div className="w-56 rounded-xl bg-white p-2 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
        ) : (
          <div className="grid h-56 w-56 place-items-center rounded-xl bg-surface text-[12px] text-muted">{error ? "Sin enlace" : "Abriendo…"}</div>
        )}
        {url && <div className="selectable w-full break-all text-center font-mono text-[15px] leading-6 text-fg">{url}</div>}
        {error && <p className="text-center text-[12.5px] text-error">{error}</p>}
        <p className="text-center text-[12px] text-muted">Quien tenga el enlace controla el estudio hasta que canceles. La primera vez macOS puede pedir permiso para aceptar conexiones.</p>
        <button onClick={() => void stop()} disabled={!url && !error && reach !== "pending"} className="h-9 rounded-md bg-surface-2 px-4 text-[13px] text-fg hover:bg-surface disabled:opacity-40">Cancelar sesión</button>
      </div>
    </Modal>
  );
}
