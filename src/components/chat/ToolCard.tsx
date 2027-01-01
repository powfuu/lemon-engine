import { ChevronRight, Layers, Loader2, FileText, GitBranch, Image as ImageIcon, Pencil, Search, Terminal, Trash2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Collapse } from "../ui/Collapse";
import { cn } from "../../lib/cn";
import { lineDiff } from "../../lib/lineDiff";
import { extOf, highlight } from "../../lib/syntax";
import type { ChatMessage } from "../../features/chat/chatStore";
import { unwrapShell } from "../../features/chat/codexEvents";

type ToolMsg = Extract<ChatMessage, { kind: "tool" }>;

const ICON: Record<ToolMsg["name"], LucideIcon> = {
  list_files: FileText, read_file: FileText, search_files: Search, write_file: Pencil, edit_file: Pencil,
  delete_file: Trash2, run_command: Terminal, git: GitBranch, generate_image: ImageIcon, view_image: ImageIcon,
};

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Verb + target, like "Ejecutó · ls -la" (Claude/Codex style). */
function parts(m: ToolMsg): [string, string] {
  const a = m.args;
  const run = m.status === "running";
  switch (m.name) {
    case "list_files": return [run ? "Listando" : "Listó", str(a.path) || "/"];
    case "read_file": return [run ? "Leyendo" : "Leyó", str(a.path)];
    case "search_files": return [run ? "Buscando" : "Buscó", `${str(a.query)}${str(a.path) ? ` en ${str(a.path)}` : ""}`];
    case "write_file": return [run ? "Escribiendo" : "Escribió", str(a.path)];
    case "edit_file": return [run ? "Editando" : "Editó", str(a.path)];
    case "delete_file": return [run ? "Borrando" : "Borró", str(a.path)];
    case "git": return ["Git", `${str(a.action)} (${str(a.repo)})`];
    case "view_image": return [run ? "Mirando" : "Miró", str(a.path)];
    case "generate_image": return [run ? "Generando imagen" : "Generó imagen", str(a.prompt).slice(0, 80)];
    case "run_command": return [run ? "Ejecutando" : "Ejecutó", unwrapShell(str(a.command)).split("\n")[0]!];
  }
}

export const toolSummary = (m: ToolMsg) => parts(m).join(" · ");

/** Exit code / duration shown after a command. */
function meta(m: ToolMsg): string {
  if (m.name !== "run_command" || m.status === "running") return "";
  const code = /^exit (\S+)/.exec(m.output ?? "")?.[1];
  const secs = m.endedAt ? `${((m.endedAt - m.startedAt) / 1000).toFixed(1)} s` : "";
  return [code && code !== "0" ? `código ${code}` : "", secs].filter(Boolean).join(" · ");
}

/** One tool call as a quiet line; output/diff on demand. */
export function ToolCard({ m }: { m: ToolMsg }) {
  const [open, setOpen] = useState(false);
  const Icon = ICON[m.name] ?? Terminal;
  const [verb, target] = parts(m);
  const body = m.output?.replace(/^exit \S+\n?/, "") ?? "";
  const expandable = !!body.trim() || m.name === "edit_file" || !!m.image || m.name === "run_command";
  return (
    <div className="group/tool">
      <button
        type="button"
        onClick={() => expandable && setOpen(!open)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-2 rounded-md py-0.5 text-left text-[12.5px] text-muted hover:text-fg-2"
      >
        {m.status === "running" ? <Loader2 size={13} className="shrink-0 animate-spin text-accent" /> : <Icon size={13} strokeWidth={1.75} className={cn("shrink-0", m.status === "error" ? "text-error" : "text-faint")} />}
        <span className="shrink-0">{verb}</span>
        <code className={cn("min-w-0 truncate font-mono text-[11.5px]", m.status === "error" ? "text-error/90" : "text-fg-2")}>{target}</code>
        {meta(m) && <span className="shrink-0 text-[11px] text-faint">{meta(m)}</span>}
        {m.status === "cancelled" && <span className="shrink-0 text-[11px] text-faint">cancelado</span>}
        {expandable && <ChevronRight size={12} className={cn("shrink-0 text-faint opacity-0 transition duration-200 ease-[var(--ease-out)] group-hover/tool:opacity-100", open && "rotate-90 opacity-100")} />}
      </button>
      <Collapse open={open}>
        <div className="mb-1 ml-5 mt-1 rounded-lg bg-bg/60 p-2.5">
          {m.name === "run_command" && <pre className="selectable mb-1.5 whitespace-pre-wrap break-words font-mono text-[11px] text-fg-2">$ {unwrapShell(str(m.args.command))}</pre>}
          {m.name === "edit_file" && <EditDiff path={str(m.args.path)} old={str(m.args.old)} neu={str(m.args.new)} />}
          {body.trim() && <pre className="selectable max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-muted">{body}</pre>}
          {m.image && <img src={m.image} alt="Imagen generada" className="mt-2 max-h-64 rounded-md bg-surface-2/60" />}
        </div>
      </Collapse>
      {!open && m.image && <img src={m.image} alt="Imagen generada" className="ml-5 mt-1 max-h-40 rounded-md bg-surface-2/60" />}
    </div>
  );
}

/** Consecutive tool calls folded into one line: "Ejecutó 5 comandos · Editó 2 archivos". */
export function ToolGroup({ items }: { items: ToolMsg[] }) {
  const running = items.some((m) => m.status === "running");
  const [open, setOpen] = useState(false);
  if (items.length <= 2) return <div className="flex flex-col">{items.map((m) => <ToolCard key={m.id} m={m} />)}</div>;
  const cmds = items.filter((m) => m.name === "run_command").length;
  const edits = items.filter((m) => ["write_file", "edit_file", "delete_file"].includes(m.name)).length;
  const reads = items.length - cmds - edits;
  const label = [
    cmds && `${cmds} ${cmds === 1 ? "comando" : "comandos"}`,
    edits && `${edits} ${edits === 1 ? "archivo editado" : "archivos editados"}`,
    reads && `${reads} ${reads === 1 ? "lectura" : "lecturas"}`,
  ].filter(Boolean).join(" · ");
  const errors = items.filter((m) => m.status === "error").length;
  const last = items.at(-1)!;
  return (
    <div className="flex flex-col">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="group/g flex items-center gap-2 py-0.5 text-left text-[12.5px] text-muted hover:text-fg-2">
        {running ? <Loader2 size={13} className="animate-spin text-accent" /> : <Layers size={13} strokeWidth={1.75} className="text-faint" />}
        <span>{running ? "Trabajando" : "Ejecutó"} {label}</span>
        {errors > 0 && <span className="text-[11px] text-error/90">{errors} con error</span>}
        <ChevronRight size={12} className={cn("text-faint transition duration-200 ease-[var(--ease-out)]", open && "rotate-90")} />
      </button>
      <Collapse open={open}>
        <div className="ml-1.5 flex flex-col border-l border-line-soft pl-3">{items.map((m) => <ToolCard key={m.id} m={m} />)}</div>
      </Collapse>
      {!open && running && <div className="ml-1.5 border-l border-line-soft pl-3"><ToolCard m={last} /></div>}
    </div>
  );
}

function EditDiff({ path, old, neu }: { path: string; old: string; neu: string }) {
  const ext = extOf(path);
  return (
    <pre className="selectable mb-2 max-h-60 overflow-auto font-mono text-[11px] leading-relaxed">
      {lineDiff(old, neu).map((l, i) => (
        <div key={i} className={cn(l.kind === "add" && "bg-success/10", l.kind === "del" && "bg-error/10")}>
          <span className="select-none text-faint">{l.kind === "add" ? "+ " : l.kind === "del" ? "- " : "  "}</span>
          {highlight(l.text, ext)}
        </div>
      ))}
    </pre>
  );
}
