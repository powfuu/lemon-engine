import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { useChats } from "../chat/chatStore";
import { useSettings } from "../../stores/settingsStore";
import { useUi } from "../../stores/uiStore";
import { useAssets } from "../studio/assets";
import { useGit } from "../git/gitStore";
import { isTauri } from "../../lib/platform";
import { Modal } from "../../components/ui/Modal";
import { qrSvg } from "./qr";
import { pumpRemote, useRemote } from "./remote";

/** Coalesce bursts (a streaming reply changes the chat many times a second) into one publish. */
const PUBLISH_DELAY_MS = 30;
/** Safety net only: changes and phone actions are pushed the moment they happen. */
const FALLBACK_MS = 1500;

/**
 * Keeps the phone in sync even when the QR dialog is closed. Push, not poll: any change in the
 * studio is published within ~30 ms, and an action from the phone runs as soon as it arrives
 * (Rust emits "remote-job"), instead of waiting for a 400 ms loop on each side.
 */
export function RemoteHost() {
  const on = useRemote((s) => s.session !== null);
  const dialog = useRemote((s) => s.openDialog);
  useEffect(() => {
    if (!on) return;
    let stop = false;
    let busy = false;
    let again = false;
    let timer = 0;
    const tick = async () => {
      if (stop) return;
      if (busy) { again = true; return; } // run once more right after, with the newest state
      busy = true;
      try { await pumpRemote(); }
      finally {
        busy = false;
        if (again && !stop) { again = false; void tick(); }
      }
    };
    const soon = () => {
      if (stop || timer) return;
      timer = window.setTimeout(() => { timer = 0; void tick(); }, PUBLISH_DELAY_MS);
    };
    void tick();
    const id = window.setInterval(() => void tick(), FALLBACK_MS);
    const unsubs = [useChats.subscribe(soon), useSettings.subscribe(soon), useUi.subscribe(soon), useAssets.subscribe(soon), useGit.subscribe(soon)];
    let unlisten: (() => void) | undefined;
    if (isTauri) void listen("remote-job", () => void tick()).then((u) => { if (stop) u(); else unlisten = u; });
    return () => {
      stop = true;
      window.clearInterval(id);
      window.clearTimeout(timer);
      unsubs.forEach((u) => u());
      unlisten?.();
    };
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
