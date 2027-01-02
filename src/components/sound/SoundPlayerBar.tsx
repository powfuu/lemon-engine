/** Compact global player that lives in the bottom status bar, so a track stays playing and
 *  controllable from any tab. Renders nothing until a track is loaded. */
import { ListMusic, Loader2, Music, Pause, Play, Repeat, SkipBack, SkipForward, X } from "lucide-react";
import { useSoundPlayer } from "../../features/sound/player";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function SoundPlayerBar() {
  const { slug, title, duration, playing, loading, repeat, playAll, pos, toggle, seek, next, prev, setRepeat, setPlayAll, close } = useSoundPlayer();
  if (!slug) return null;
  const pct = duration ? Math.min(100, (pos / duration) * 100) : 0;
  const ico = "grid h-5 w-5 place-items-center rounded text-faint hover:bg-surface-2 hover:text-fg";
  return (
    <div className="flex items-center gap-1.5 text-fg-2">
      <Music size={11} className="shrink-0 text-accent" />
      <span className="max-w-[120px] truncate font-sans text-[11px] text-fg-2" title={title}>{title}</span>
      <button onClick={prev} title="Canción anterior" className={ico}><SkipBack size={12} /></button>
      <button onClick={toggle} title={playing ? "Pausar" : "Reproducir"} className="grid h-5 w-5 place-items-center rounded-full bg-accent/15 text-accent hover:bg-accent/25">
        {loading ? <Loader2 size={11} className="animate-spin" /> : playing ? <Pause size={11} /> : <Play size={11} />}
      </button>
      <button onClick={() => next()} title="Canción siguiente" className={ico}><SkipForward size={12} /></button>
      <input type="range" min={0} max={duration || 0} step={0.01} value={pos} onChange={(e) => seek(Number(e.target.value))} aria-label="Posición"
        style={{ background: `linear-gradient(to right, var(--accent, #10b981) ${pct}%, rgba(255,255,255,0.14) ${pct}%)` }}
        className="h-1 w-24 cursor-pointer appearance-none rounded-full [&::-webkit-slider-thumb]:size-2.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-accent" />
      <span className="shrink-0 tabular-nums text-[10px] text-faint">{fmt(pos)}/{fmt(duration)}</span>
      <button onClick={() => setPlayAll(!playAll)} aria-pressed={playAll} title={playAll ? "Reproducir todo: activado" : "Reproducir todo"} className={ico}><ListMusic size={12} className={playAll ? "text-accent" : ""} /></button>
      <button onClick={() => setRepeat(!repeat)} aria-pressed={repeat} title={repeat ? "Repetir activado" : "Repetir"} className={ico}><Repeat size={12} className={repeat ? "text-accent" : ""} /></button>
      <button onClick={close} title="Cerrar" className={ico}><X size={12} /></button>
    </div>
  );
}
