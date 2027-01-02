import { MoveHorizontal, User } from "lucide-react";
import type { View } from "../../features/models2d/spec2d";
import { cn } from "../../lib/cn";

/** Priority gameplay view for the animations: 90° profile (side-scroller) or 0° front (town NPCs). */
export function ViewToggle({ view, onView }: { view: View; onView: (v: View) => void }) {
  const opt = (v: View, icon: React.ReactNode, label: string, hint: string) => (
    <button type="button" role="radio" aria-checked={view === v} onClick={() => onView(v)}
      className={cn("flex flex-1 items-start gap-2 rounded-md p-2.5 text-left", view === v ? "bg-accent/12 ring-1 ring-accent/60" : "bg-bg hover:bg-surface-2")}>
      <span className={cn("mt-0.5", view === v ? "text-accent" : "text-muted")}>{icon}</span>
      <span className="min-w-0">
        <span className="block text-[12px] font-medium text-fg">{label}</span>
        <span className="block text-[11px] leading-snug text-muted">{hint}</span>
      </span>
    </button>
  );
  return (
    <div className="flex gap-2" role="radiogroup" aria-label="Vista de las animaciones">
      {opt(90, <MoveHorizontal size={14} />, "Perfil 90°", "Juego lateral (por defecto)")}
      {opt(0, <User size={14} />, "Frontal 0°", "NPC de ciudad / diálogo")}
    </div>
  );
}
