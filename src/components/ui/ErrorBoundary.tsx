import { Component, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";

/**
 * Contains a crash to one region of the UI; sessions keep running underneath.
 * `quiet`: for overlays (tooltips, toasts, dialogs) — on error render nothing and recover on the
 * next tick, so a broken overlay can never take the whole app down to a black window.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; label: string; quiet?: boolean }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(`[${this.props.label}]`, error);
    if (this.props.quiet) window.setTimeout(() => this.setState({ error: null }), 1000);
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.quiet) return null;
    return (
      <div className="grid h-full place-items-center bg-bg p-6">
        <div className="max-w-sm text-center">
          <TriangleAlert size={20} className="mx-auto mb-3 text-error" />
          <div className="text-[13px] font-medium text-fg">{this.props.label}: se produjo un error</div>
          <div className="selectable mt-1 font-mono text-[11px] text-muted">{this.state.error.message}</div>
          <button onClick={() => this.setState({ error: null })} className="mt-4 h-7 rounded-md px-3 text-[12px] text-fg hover:bg-surface bg-surface-2/60">
            Reintentar
          </button>
        </div>
      </div>
    );
  }
}
