(() => {
  const pending = new Map();
  let deliver;
  const host = () => (parent !== window ? parent : window.opener);

  // Tap the game's WebAudio output so a recording can include its sound. Whenever anything connects
  // to a context's hardware output we also tee it into a MediaStreamDestination; if the game never
  // plays a sound no tap is created and the clip stays video-only (that's the "solo si suena" rule).
  let audioDest;
  try {
    const origConnect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...rest) {
      try {
        if (dest && dest.context && dest === dest.context.destination) {
          if (!audioDest || audioDest.context !== dest.context) audioDest = dest.context.createMediaStreamDestination();
          origConnect.call(this, audioDest);
        }
      } catch {}
      return origConnect.call(this, dest, ...rest);
    };
  } catch {}

  // Single webm clip (canvas video + game audio) recorded in-page, returned to the host on stop.
  let recorder, recChunks, recMime;
  const pickMime = () => ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || "video/webm";
  function startClip(fps, port) {
    try {
      const canvas = document.querySelector("canvas");
      if (!canvas?.width || !canvas.height) throw new Error("El juego aún no tiene imagen");
      const stream = canvas.captureStream(fps || 40);
      if (audioDest) for (const track of audioDest.stream.getAudioTracks()) stream.addTrack(track);
      recMime = pickMime();
      recChunks = [];
      recorder = new MediaRecorder(stream, { mimeType: recMime, videoBitsPerSecond: 8e6, audioBitsPerSecond: 160e3 });
      recorder.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
      recorder.onstop = () => { port.postMessage(new Blob(recChunks, { type: recMime })); port.close(); recorder = null; };
      recorder.onerror = (e) => { port.postMessage(String(e.error?.message || e.error || "Error de grabación")); port.close(); recorder = null; };
      recorder.start(250);
    } catch (error) {
      port.postMessage(String(error && error.message ? error.message : error));
      port.close();
      recorder = null;
    }
  }
  function stopClip() { if (recorder && recorder.state !== "inactive") recorder.stop(); }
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
    if (data?.type === "lemon-record") {
      if (data.on && ports[0]) startClip(data.fps, ports[0]);
      else stopClip();
      return;
    }
    if (data?.type === "lemon-command" && deliver) { deliver(JSON.stringify({ cmd: data.cmd })); return; }
    if (data?.type !== "lemon-patch") return;
    const patch = JSON.stringify({ path: data.path, source: data.source });
    if (deliver) deliver(patch);
    else pending.set(data.path, patch);
  });
})();
