/** Shared sound playback: a global bottom-bar player that keeps a track playing (and controllable)
 *  from any tab. The decoded buffer, the AudioContext and the queue live here, outside any component,
 *  so switching tabs or the selected track never cuts the audio. Prev/Next walk the track library. */
import { create } from "zustand";
import { readAudio } from "./sound";
import type { LoopPoints, SoundEntry } from "./spec";

let ctx: AudioContext | null = null;
let src: AudioBufferSourceNode | null = null;
let buf: AudioBuffer | null = null;
let lp: LoopPoints | null = null; // seamless-loop points from the track's meta, if any
let root = "";
let queue: SoundEntry[] = []; // the library order, for prev/next
let token = 0; // guards against a slow decode landing after the user moved on
let startAt = 0; // ctx.currentTime when the current source started
let startOff = 0; // buffer offset at that moment
let raf = 0;

export const playerCtx = () => (ctx ??= new AudioContext());

function wrap(raw: number, duration: number): number {
  if (useSoundPlayer.getState().repeat) return raw % (duration || 1);
  if (lp && raw >= lp.end) { const len = lp.end - lp.start; return lp.start + ((raw - lp.start) % len); }
  return Math.min(raw, duration);
}

function stopSource() {
  const s = src;
  src = null;
  if (s) { s.onended = null; try { s.stop(); } catch { /* already stopped */ } }
  cancelAnimationFrame(raf);
}

function track() {
  cancelAnimationFrame(raf);
  const step = () => {
    const st = useSoundPlayer.getState();
    if (!st.playing || !buf || !ctx) return;
    useSoundPlayer.setState({ pos: wrap(startOff + (ctx.currentTime - startAt), buf.duration) });
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

function begin(from: number) {
  const c = playerCtx();
  void c.resume();
  stopSource();
  const s = c.createBufferSource();
  s.buffer = buf!;
  s.connect(c.destination);
  // "Repetir" loops the whole track; otherwise honour the track's own seamless-loop points.
  if (useSoundPlayer.getState().repeat) { s.loop = true; s.loopStart = 0; s.loopEnd = buf!.duration; }
  else if (lp) { s.loop = true; s.loopStart = lp.start; s.loopEnd = lp.end; }
  s.onended = () => {
    if (src !== s) return;
    src = null;
    // Chain to the next track only when "reproducir todo" is on; otherwise just stop at the end.
    if (useSoundPlayer.getState().playAll) useSoundPlayer.getState().next(true);
    else useSoundPlayer.setState({ playing: false, pos: buf ? buf.duration : 0 });
  };
  const off = Math.min(Math.max(0, from), buf!.duration - 0.001);
  s.start(0, off);
  startAt = c.currentTime;
  startOff = off;
  src = s;
}

async function load(entry: SoundEntry) {
  const mine = ++token;
  useSoundPlayer.setState({ slug: entry.slug, title: entry.meta.title || entry.slug, loading: true, playing: false, pos: 0, duration: 0 });
  try {
    const url = await readAudio(root, entry.slug, entry.meta);
    const bytes = await (await fetch(url)).arrayBuffer();
    const decoded = await playerCtx().decodeAudioData(bytes);
    if (mine !== token) return; // a newer request superseded this one
    buf = decoded;
    lp = entry.meta.loop ?? null;
    begin(0);
    useSoundPlayer.setState({ duration: decoded.duration, loading: false, playing: true, pos: 0 });
    track();
  } catch {
    if (mine === token) useSoundPlayer.setState({ loading: false, playing: false });
  }
}

interface PlayerState {
  slug: string | null;
  title: string;
  duration: number;
  playing: boolean;
  loading: boolean;
  repeat: boolean;
  /** When a track ends, auto-advance to the next one. Off by default. */
  playAll: boolean;
  pos: number;
  /** Play a track; `list` is the library order so prev/next can walk it. */
  play(atRoot: string, entry: SoundEntry, list: SoundEntry[]): void;
  toggle(): void;
  seek(t: number): void;
  next(auto?: boolean): void;
  prev(): void;
  setRepeat(on: boolean): void;
  setPlayAll(on: boolean): void;
  close(): void;
}

export const useSoundPlayer = create<PlayerState>((set, get) => ({
  slug: null,
  title: "",
  duration: 0,
  playing: false,
  loading: false,
  repeat: false,
  playAll: false,
  pos: 0,
  play(atRoot, entry, list) {
    root = atRoot;
    queue = list.length ? list : [entry];
    void load(entry);
  },
  toggle() {
    if (!buf) return;
    if (get().playing) {
      const pos = wrap(startOff + (playerCtx().currentTime - startAt), buf.duration);
      stopSource();
      set({ playing: false, pos });
    } else {
      // If the track finished (playhead at the end), play again from the start instead of doing nothing.
      const from = get().pos >= get().duration - 0.05 ? 0 : get().pos;
      begin(from);
      set({ playing: true, pos: from });
      track();
    }
  },
  seek(t) {
    const pos = Math.max(0, Math.min(t, get().duration));
    if (get().playing && buf) begin(pos);
    set({ pos });
  },
  next(auto = false) {
    if (queue.length < 2) {
      if (auto) { set({ playing: false, pos: 0 }); } // single track finished
      return;
    }
    const i = queue.findIndex((e) => e.slug === get().slug);
    void load(queue[(i + 1) % queue.length]!);
  },
  prev() {
    if (queue.length < 2) { get().seek(0); return; }
    const i = queue.findIndex((e) => e.slug === get().slug);
    void load(queue[(i - 1 + queue.length) % queue.length]!);
  },
  setRepeat(on) {
    set({ repeat: on });
    if (get().playing && buf) begin(get().pos); // re-arm the source with the new loop setting
  },
  setPlayAll(on) {
    set({ playAll: on });
  },
  close() {
    token++;
    stopSource();
    buf = null;
    lp = null;
    queue = [];
    set({ slug: null, title: "", duration: 0, playing: false, loading: false, pos: 0 });
  },
}));
