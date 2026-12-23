import { motion } from "framer-motion";
import { spring } from "../../lib/motion";
import { useId, type ReactNode } from "react";
import { cn } from "../../lib/cn";

/** Docked panel with an engine-style title bar (Unity/Unreal). */
export function Dock({ title, icon, actions, children, className }: { title: ReactNode; icon?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("panel flex min-h-0 min-w-0 flex-col", className)}>
      <header className="panel-header flex h-9 shrink-0 items-center gap-2 px-3">
        {icon && <span className="text-accent/80">{icon}</span>}
        <span className="term-heading truncate">{title}</span>
        <div className="flex-1" />
        {actions}
      </header>
      <div className="relative min-h-0 flex-1">{children}</div>
    </section>
  );
}

/** Tabs used in dock title bars. */
export function DockTabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; icon?: ReactNode; onDragEnter?: React.DragEventHandler }[]; value: T; onChange: (v: T) => void }) {
  const group = useId(); // one sliding highlight per tab bar
  return (
    <div role="tablist" className="flex h-full items-stretch">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          onDragEnter={t.onDragEnter}
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            "relative my-1 flex items-center gap-1.5 rounded-md px-2.5 text-[12px] transition-colors",
            value === t.id ? "text-fg" : "text-muted hover:bg-surface hover:text-fg-2",
          )}
        >
          {value === t.id && <motion.span layoutId={`dock-tab-${group}`} transition={spring.snappy} className="absolute inset-0 rounded-md bg-surface-2" />}
          <span className="relative flex items-center gap-1.5">{t.icon}{t.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Small toolbar button with optional label. */
export function ToolButton({ icon, label, onClick, disabled, active, tone }: { icon: ReactNode; label?: string; title?: string; onClick?: () => void; disabled?: boolean; active?: boolean; tone?: "play" | "stop" }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      className={cn(
        "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-all duration-150 disabled:opacity-35",
        active ? "bg-surface-2 text-fg" : "text-fg-2 hover:bg-surface-2 hover:text-fg",
        tone === "play" && (active ? "bg-success/15 text-success" : "text-success"),
        tone === "stop" && "text-error",
      )}
    >
      {icon}
      {label && <span>{label}</span>}
    </button>
  );
}
