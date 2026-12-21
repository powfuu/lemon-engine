(() => {
  const pending = new Map();
  let deliver;
  const host = () => (parent !== window ? parent : window.opener);
  window.lemonReady = (callback) => {
    deliver = callback;
    for (const patch of pending.values()) deliver(patch);
    pending.clear();
    host()?.postMessage("[LemonReady]", "*");
  };
  // Read WebGL before the browser discards its drawing buffer. Keep the
  // recording dimensions stable even when the editor panel is resized.
  const requests = [];
  const buffer = document.createElement("canvas");
  let session;
  window.lemonDrawn = () => {
    const canvas = document.querySelector("canvas");
    for (const { port, video } of requests.splice(0)) {
      try {
        if (!canvas?.width || !canvas.height) throw new Error("El juego aún no tiene imagen");
        let target = canvas;
        if (video) {
          if (session !== video) {
            session = video;
            buffer.width = 1280;
            buffer.height = 720;
          }
          const ctx = buffer.getContext("2d", { alpha: false });
          const scale = Math.min(buffer.width / canvas.width, buffer.height / canvas.height);
          const w = canvas.width * scale, h = canvas.height * scale;
          ctx.fillRect(0, 0, buffer.width, buffer.height);
          ctx.drawImage(canvas, (buffer.width - w) / 2, (buffer.height - h) / 2, w, h);
          target = buffer;
        }
        target.toBlob((blob) => {
          port.postMessage(blob || "No se pudo leer el fotograma");
          port.close();
        }, video ? "image/jpeg" : "image/png", 0.9);
      } catch (error) {
        port.postMessage(String(error));
        port.close();
      }
    }
  };
  window.addEventListener("message", ({ source, data, ports }) => {
    const h = host();
    const fromHost = (h && source === h) || (parent === window && source === window);
    if (!fromHost) return;
    if (data?.type === "lemon-capture" && deliver && ports[0]) {
      requests.push({ port: ports[0], video: data.video });
      if (requests.length === 1) deliver("capture");
      return;
    }
    if (data?.type === "lemon-command" && deliver) { deliver(JSON.stringify({ cmd: data.cmd })); return; }
    if (data?.type !== "lemon-patch") return;
    const patch = JSON.stringify({ path: data.path, source: data.source });
    if (deliver) deliver(patch);
    else pending.set(data.path, patch);
  });
})();
