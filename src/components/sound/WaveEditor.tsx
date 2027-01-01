/** Dependency-free waveform + player + deterministic editor for one track.
 *  Web Audio decodes the file; a canvas draws it; click seeks, drag selects a region; edits re-encode WAV. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Play, Pause, Scissors, Repeat, Volume2, Sparkles, X } from "lucide-react";
import { concatSamples, encodeWav, fadeSamples, gainSamples, trimSamples } from "../../features/sound/audio";
import { askSound, readAudio, setLoop, writeAudio } from "../../features/sound/sound";
import { modifySegmentPrompt, type SoundEntry } from "../../features/sound/spec";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}.${String(Math.floor((s % 1) * 100)).padStart(2, "0")}`;

export function WaveEditor({ root, entry }: { root: string; entry: SoundEntry }) {
  const { slug, meta } = entry;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const bufRef = useRef<AudioBuffer | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);
  const startRef = useRef<{ at: number; off: number } | null>(null); // ctx time + buffer offset when playback began
  const [dur, setDur] = useState(0);
  const [rev, setRev] = useState(0); // bumps when a buffer finishes loading, to force a redraw
  const [pos, setPos] = useState(0); // playhead seconds
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [err, setErr] = useState("");
  const [modify, setModify] = useState("");

  const ctx = () => (ctxRef.current ??= new AudioContext());

  const loopWrap = useCallback((raw: number, duration: number) => {
    if (meta.loop && raw >= meta.loop.end) {
      const len = meta.loop.end - meta.loop.start;
      return meta.loop.start + ((raw - meta.loop.start) % len);
    }
    return Math.min(raw, duration);
  }, [meta.loop]);

  const draw = useCallback(() => {
    const cv = canvasRef.current, buf = bufRef.current;
    if (!cv || !buf) return;
    const g = cv.getContext("2d")!;
    const w = (cv.width = cv.clientWidth * devicePixelRatio);
    const h = (cv.height = cv.clientHeight * devicePixelRatio);
    const toX = (t: number) => (t / buf.duration) * w;
    g.clearRect(0, 0, w, h);
    const selA = sel ? toX(sel.a) : -1, selB = sel ? toX(sel.b) : -1;
    if (meta.loop) { g.fillStyle = "rgba(16,185,129,0.10)"; g.fillRect(toX(meta.loop.start), 0, toX(meta.loop.end) - toX(meta.loop.start), h); }
    if (sel) { g.fillStyle = "rgba(255,255,255,0.06)"; g.fillRect(selA, 0, selB - selA, h); }
    const data = buf.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / w));
    for (let x = 0; x < w; x++) {
      let min = 1, max = -1;
      for (let i = 0; i < step; i++) { const v = data[x * step + i] ?? 0; if (v < min) min = v; if (v > max) max = v; }
      g.fillStyle = sel && x >= selA && x <= selB ? "#cbd5e1" : "#525b68";
      g.fillRect(x, ((1 - max) / 2) * h, 1, Math.max(1, ((max - min) / 2) * h));
    }
    if (meta.loop) {
      g.strokeStyle = "#22c55e"; g.lineWidth = 2 * devicePixelRatio;
      for (const t of [meta.loop.start, meta.loop.end]) { const x = toX(t); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    }
    // Playhead
    const px = toX(pos);
    g.strokeStyle = "#f8fafc"; g.lineWidth = 1.5 * devicePixelRatio;
    g.beginPath(); g.moveTo(px, 0); g.lineTo(px, h); g.stroke();
  }, [sel, meta.loop, pos]);

  const load = useCallback(async () => {
    setErr("");
    try {
      const url = await readAudio(root, slug, meta);
      const bytes = await (await fetch(url)).arrayBuffer();
      bufRef.current = await ctx().decodeAudioData(bytes);
      setDur(bufRef.current.duration);
      setPos(0);
      setSel(null);
      setRev((r) => r + 1); // force a draw now that the buffer exists
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo leer el audio (¿aún no generado?)");
      bufRef.current = null;
    }
  }, [root, slug, meta]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { draw(); }, [draw, rev]);
  useEffect(() => () => { srcRef.current?.stop(); void ctxRef.current?.close(); ctxRef.current = null; }, []);

  // Animated playhead while playing.
  useEffect(() => {
    if (!playing) return;
    let on = true;
    const loop = () => {
      if (!on) return;
      const buf = bufRef.current, st = startRef.current, c = ctxRef.current;
      if (buf && st && c) setPos(loopWrap(st.off + (c.currentTime - st.at), buf.duration));
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    return () => { on = false; };
  }, [playing, loopWrap]);

  const stop = () => { const s = srcRef.current; srcRef.current = null; startRef.current = null; s?.stop(); setPlaying(false); };

  const play = (from = pos) => {
    const buf = bufRef.current; if (!buf) return;
    const s = srcRef.current; srcRef.current = null; s?.stop();
    const c = ctx();
    void c.resume();
    const src = c.createBufferSource();
    src.buffer = buf;
    src.connect(c.destination);
    if (meta.loop) { src.loop = true; src.loopStart = meta.loop.start; src.loopEnd = meta.loop.end; }
    src.onended = () => { if (srcRef.current === src) { srcRef.current = null; startRef.current = null; setPlaying(false); setPos(0); } };
    const off = Math.min(Math.max(0, from), buf.duration - 0.001);
    src.start(0, off);
    startRef.current = { at: c.currentTime, off };
    srcRef.current = src;
    setPlaying(true);
  };

  const onPointer = (e: React.PointerEvent) => {
    const buf = bufRef.current, cv = canvasRef.current; if (!buf || !cv) return;
    e.preventDefault();
    const rect = cv.getBoundingClientRect();
    const at = (x: number) => Math.max(0, Math.min(buf.duration, ((x - rect.left) / rect.width) * buf.duration));
    const downX = e.clientX;
    const a = at(downX);
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - downX) <= 3) return; // tolerate a jittery click
      moved = true;
      const b = at(ev.clientX);
      setSel({ a: Math.min(a, b), b: Math.max(a, b) });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!moved) { setSel(null); setPos(a); if (srcRef.current) play(a); } // click = seek
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const channel = () => bufRef.current!.getChannelData(0);
  const rate = () => bufRef.current!.sampleRate;

  const apply = async (samples: Float32Array) => {
    try {
      await writeAudio(root, slug, meta, encodeWav(samples, rate()));
      toast({ kind: "success", title: "Audio actualizado" });
      await load();
    } catch (e) { toast({ kind: "error", title: "No se pudo guardar", detail: e instanceof Error ? e.message : String(e) }); }
  };

  const doTrim = () => { if (!bufRef.current || !sel) return; void apply(trimSamples(channel(), rate(), sel.a, sel.b)); };
  const doFade = () => { if (!bufRef.current) return; void apply(fadeSamples(channel(), rate(), 0.05, 0.1)); };
  const doHalf = () => { if (!bufRef.current) return; void apply(gainSamples(channel(), 0.5)); };
  const doLoop = () => { if (!sel) return; void setLoop(root, slug, meta, { start: sel.a, end: sel.b }); };
  const clearLoop = () => void setLoop(root, slug, meta, null);
  const sendSegment = () => {
    if (!sel || !modify.trim()) return;
    askSound(root, slug, modifySegmentPrompt(slug, sel.a, sel.b, modify.trim()));
    setModify("");
    toast({ kind: "info", title: "Enviado al agente", detail: `Tramo ${fmt(sel.a)}–${fmt(sel.b)}` });
  };
  const doAppendSel = () => { if (!bufRef.current || !sel) return; void apply(concatSamples([channel(), trimSamples(channel(), rate(), sel.a, sel.b)])); };

  const btn = "flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] disabled:opacity-40";
  return (
    <div className="flex flex-col gap-2 border-b border-line p-3">
      <div className="flex items-center gap-2 text-[11px] text-muted">
        <button onClick={playing ? stop : () => play()} disabled={!dur} className={cn(btn, "bg-accent/15 text-accent hover:bg-accent/25")}>
          {playing ? <Pause size={13} /> : <Play size={13} />} {playing ? "Parar" : "Reproducir"}
        </button>
        <span className="tabular-nums text-fg-2">{fmt(pos)}</span>
        <span className="tabular-nums">/ {fmt(dur)}</span>
        {sel && <span className="text-fg-2">· Selección {fmt(sel.a)}–{fmt(sel.b)} ({fmt(sel.b - sel.a)})</span>}
        {meta.loop && <span className="text-emerald-400">· Loop {fmt(meta.loop.start)}–{fmt(meta.loop.end)}</span>}
      </div>
      {err ? (
        <div className="rounded-md border border-line bg-surface px-3 py-4 text-center text-[12px] text-faint">{err}</div>
      ) : (
        <canvas ref={canvasRef} onPointerDown={onPointer} className="h-28 w-full touch-none select-none cursor-pointer rounded-md bg-surface" title="Click para adelantar · arrastra para seleccionar" />
      )}
      <div className="flex flex-wrap items-center gap-1">
        <button onClick={doTrim} disabled={!sel} className={cn(btn, "bg-surface hover:bg-surface-2")}><Scissors size={12} /> Recortar a selección</button>
        <button onClick={doFade} disabled={!dur} className={cn(btn, "bg-surface hover:bg-surface-2")}>Fade in/out</button>
        <button onClick={doHalf} disabled={!dur} className={cn(btn, "bg-surface hover:bg-surface-2")}><Volume2 size={12} /> −50% volumen</button>
        <button onClick={doAppendSel} disabled={!sel} className={cn(btn, "bg-surface hover:bg-surface-2")}>Duplicar selección al final</button>
        <button onClick={doLoop} disabled={!sel} className={cn(btn, "bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25")}><Repeat size={12} /> Loop = selección</button>
        {meta.loop && <button onClick={clearLoop} className={cn(btn, "bg-surface hover:bg-surface-2")}><X size={12} /> Quitar loop</button>}
      </div>
      <div className="flex items-center gap-1">
        <Sparkles size={13} className="shrink-0 text-accent" />
        <input value={modify} onChange={(e) => setModify(e.target.value)} onKeyDown={(e) => e.key === "Enter" && sendSegment()}
          placeholder={sel ? "Cambiar el tramo seleccionado con IA (ej. más épico)…" : "Selecciona un tramo para modificarlo con IA"}
          disabled={!sel} className="min-w-0 flex-1 rounded-md bg-surface px-2 py-1 text-[12px] outline-none placeholder:text-faint disabled:opacity-50" />
        <button onClick={sendSegment} disabled={!sel || !modify.trim()} className={cn(btn, "bg-accent/15 text-accent hover:bg-accent/25")}>Enviar</button>
      </div>
    </div>
  );
}
