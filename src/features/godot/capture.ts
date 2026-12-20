import { invoke } from "@tauri-apps/api/core";
import { toast } from "../../stores/toastStore";
import { gameFrame, useGodot } from "./godotStore";

function captureFrame(frame: Window, video?: string): Promise<ArrayBuffer> {
  const { port1, port2 } = new MessageChannel();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      port1.close();
      reject(new Error("El juego no respondió a la captura"));
    }, 4000);
    port1.onmessage = ({ data }) => {
      clearTimeout(timeout);
      port1.close();
      if (data instanceof Blob && data.type === (video ? "image/jpeg" : "image/png")) resolve(data.arrayBuffer());
      else reject(new Error(typeof data === "string" ? data : "Captura no válida"));
    };
    frame.postMessage({ type: "lemon-capture", video }, "*", [port2]);
  });
}

export async function screenshot() {
  try {
    const { mode, status } = useGodot.getState();
    if (status !== "running") throw new Error("Inicia el juego para capturar una imagen");
    if (mode === "web") {
      const frame = gameFrame();
      if (!frame) throw new Error("Espera a que termine de cargar el juego");
      await invoke("godot_web_screenshot", await captureFrame(frame));
    } else await invoke("godot_screenshot_clipboard");
    toast({ kind: "success", title: "Captura copiada al portapapeles" });
  } catch (e) {
    toast({ kind: "error", title: "No se pudo copiar la captura", detail: String(e) });
  }
}

interface Recorded { seconds: number; bytes: number; frames: number }
export async function startRecording(web: boolean, onError: (error: unknown) => void) {
  const frame = web ? gameFrame() : null;
  if (web && !frame) throw new Error("Espera a que termine de cargar el juego");
  await invoke("godot_record_start", { web });
  let stopped = false;
  const session = String(Date.now());
  // Overlap readback and IPC, but bound the queue and preserve capture order.
  let pending = Promise.resolve();
  let active = 0;
  const started = performance.now();
  let lastTick = -1;
  let timer = 0;
  if (frame) {
    const tick = () => {
      if (stopped || active >= 2) return;
      const slot = Math.round((performance.now() - started) / 25);
      if (slot <= lastTick) return;
      lastTick = slot;
      active++;
      const shot = captureFrame(frame, session);
      pending = Promise.all([pending, shot]).then(async ([, bytes]) => {
        await invoke("godot_web_frame", bytes, { headers: { "x-lemon-tick": String(slot) } });
      }).catch((error) => { if (!stopped) onError(error); }).finally(() => { active--; });
    };
    timer = window.setInterval(tick, 25);
    tick();
  }
  return async () => {
    stopped = true;
    clearInterval(timer);
    await pending;
    return invoke<Recorded>("godot_record_stop");
  };
}
