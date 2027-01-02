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

/** Web game: record one webm clip (canvas video + the game's own audio) inside the game frame via
 *  MediaRecorder, then hand the bytes to Rust to copy to the clipboard. Audio is included only when
 *  the game actually produced sound. */
function startWebClip(frame: Window, onError: (error: unknown) => void) {
  const { port1, port2 } = new MessageChannel();
  const started = performance.now();
  let settle: { res: (b: ArrayBuffer) => void; rej: (e: unknown) => void };
  const clip = new Promise<ArrayBuffer>((res, rej) => { settle = { res, rej }; });
  let stopped = false;
  port1.onmessage = ({ data }) => {
    if (data instanceof Blob) void data.arrayBuffer().then(settle.res, settle.rej);
    else { const err = new Error(typeof data === "string" ? data : "Grabación no válida"); if (!stopped) onError(err); settle.rej(err); }
  };
  frame.postMessage({ type: "lemon-record", on: true, fps: 40 }, "*", [port2]);
  return async () => {
    stopped = true;
    frame.postMessage({ type: "lemon-record", on: false }, "*");
    const bytes = await clip;
    port1.close();
    const seconds = (performance.now() - started) / 1000;
    return invoke<Recorded>("godot_web_clip", bytes, { headers: { "x-lemon-seconds": seconds.toFixed(3) } });
  };
}

export async function startRecording(web: boolean, onError: (error: unknown) => void) {
  if (web) {
    const frame = gameFrame();
    if (!frame) throw new Error("Espera a que termine de cargar el juego");
    return startWebClip(frame, onError);
  }
  await invoke("godot_record_start", { web: false });
  return async () => invoke<Recorded>("godot_record_stop");
}
