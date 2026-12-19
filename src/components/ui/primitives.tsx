import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function ViewHeader({ eyebrow, title, subtitle, children }: { eyebrow?: string; title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="mb-5 flex items-end gap-3">
      <div className="min-w-0 flex-1">
        {eyebrow && <div className="term-heading mb-1">{eyebrow}</div>}
        <h1 className="text-[20px] font-semibold tracking-tight text-fg">{title}</h1>
        {subtitle && <div className="mt-0.5 text-[12.5px] text-muted">{subtitle}</div>}
      </div>
      {children}
    </div>
  );
}

export function Panel({ title, count, icon, children }: { title: string; count?: number; icon?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-4 overflow-hidden rounded-lg border border-line bg-surface">
      <header className="flex h-8 items-center gap-2 border-b border-line px-3">
        {icon}
        <span className="text-[12px] font-semibold capitalize text-fg-2">{title}</span>
        {count !== undefined && <span className="rounded-full bg-surface-2 px-1.5 text-[10.5px] text-muted">{count}</span>}
      </header>
      {children}
    </section>
  );
}

export function EmptyLine({ icon: Icon, children }: { icon?: LucideIcon; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-3 py-3 text-[12.5px] text-muted">
      {Icon && <Icon size={14} className="text-faint" />}
      {children}
    </div>
  );
}
