import { Plus, RotateCw, Swords, X } from "lucide-react";
import { useState } from "react";
import { ATTACK_PRESETS, MOVE_PRESETS } from "../../features/models2d/spec2d";
import { cn } from "../../lib/cn";

const chip = (on: boolean) => cn("flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12px] transition-colors", on ? "bg-accent/15 text-fg ring-1 ring-accent/60" : "bg-bg text-muted hover:bg-surface-2 hover:text-fg");

/** Multi-select of what to generate: the turnaround (angles) and animations, grouped Movement / Attacks. */
export function TargetGrid({ turnaround, onTurnaround, turnaroundLabel, anims, onAnims }: {
  turnaround: boolean | null; // null = don't offer the angles toggle (they already exist)
  onTurnaround: (v: boolean) => void;
  turnaroundLabel: string;
  anims: string[];
  onAnims: (next: string[]) => void;
}) {
  const [custom, setCustom] = useState("");
  const toggle = (id: string) => onAnims(anims.includes(id) ? anims.filter((x) => x !== id) : [...anims, id]);
  const addCustom = () => { const id = custom.trim().toLowerCase().replace(/\s+/g, "-"); if (id && !anims.includes(id)) onAnims([...anims, id]); setCustom(""); };
  const presetIds = [...MOVE_PRESETS, ...ATTACK_PRESETS].map((p) => p.id);
  const extra = anims.filter((a) => !presetIds.includes(a));
  return (
    <div className="flex flex-col gap-3">
      {turnaround !== null && (
        <button type="button" role="switch" aria-checked={turnaround} onClick={() => onTurnaround(!turnaround)} className={cn(chip(turnaround), "w-fit")}>
          <RotateCw size={13} /> {turnaroundLabel}
        </button>
      )}
      <div>
        <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-faint">Movimiento</span>
        <div className="flex flex-wrap gap-1.5">{MOVE_PRESETS.map((p) => <button key={p.id} type="button" role="switch" aria-checked={anims.includes(p.id)} onClick={() => toggle(p.id)} className={chip(anims.includes(p.id))}>{p.label}</button>)}</div>
      </div>
      <div>
        <span className="mb-1 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-faint"><Swords size={11} /> Ataques</span>
        <div className="flex flex-wrap gap-1.5">
          {ATTACK_PRESETS.map((p) => <button key={p.id} type="button" role="switch" aria-checked={anims.includes(p.id)} onClick={() => toggle(p.id)} className={chip(anims.includes(p.id))}>{p.label}</button>)}
          {extra.map((a) => <span key={a} className={cn(chip(true), "pr-1.5")}>{a}<button type="button" onClick={() => toggle(a)} title="Quitar" className="ml-0.5 rounded hover:bg-black/20"><X size={12} /></button></span>)}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <input value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustom(); } }} placeholder="Añade un ataque o animación (ej.: ataque-katana, hechizo-fuego)…"
          className="h-8 flex-1 rounded-md bg-bg px-2.5 text-[12px] text-fg outline-none placeholder:text-faint focus:ring-1 focus:ring-accent/60" />
        <button type="button" onClick={addCustom} disabled={!custom.trim()} className="grid size-8 place-items-center rounded-md bg-bg text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-40"><Plus size={14} /></button>
      </div>
    </div>
  );
}
