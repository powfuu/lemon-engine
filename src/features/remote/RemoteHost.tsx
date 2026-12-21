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
  const publicUrl = urls.find((u) => u.startsWith("https://")) ?? "";
  const home = urls.filter((u) => u.startsWith("http://"));
  const url = publicUrl || (reach === "lan" ? (home[0] ?? "") : "");
  let svg = "";
  if (url) { try { svg = qrSvg(url); } catch { svg = ""; } }
  const note = publicUrl
    ? "Este enlace sigue vivo cuando sales de casa. El ordenador tiene que quedarse encendido. Cancelar sesión lo corta."
    : reach === "lan"
      ? "No pude abrir el acceso desde fuera. En esta WiFi sí puedes entrar."
      : "Abriendo un enlace para usarlo fuera de casa…";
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
        {publicUrl && home.length > 0 && (
          <div className="flex w-full flex-col gap-1">
            <div className="text-[11px] text-muted">En casa</div>
            {home.map((u) => <div key={u} className="selectable break-all font-mono text-[11px] text-muted">{u}</div>)}
          </div>
        )}
        {error && <p className="text-center text-[12.5px] text-error">{error}</p>}
        <p className="text-center text-[12px] text-muted">Quien tenga el enlace controla el estudio hasta que canceles. La primera vez macOS puede pedir permiso para aceptar conexiones.</p>
        <button onClick={() => void stop()} disabled={!url && !error && reach !== "pending"} className="h-9 rounded-md bg-surface-2 px-4 text-[13px] text-fg hover:bg-surface disabled:opacity-40">Cancelar sesión</button>
      </div>
    </Modal>
  );
}
