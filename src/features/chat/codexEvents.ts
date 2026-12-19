/**
 * Translates `codex exec --json` events (one JSON object per line) into chat operations, so a
 * turn run by Codex looks like any other: assistant text, command cards, file-edit cards, errors.
 */
import type { ToolName } from "./tools";

export type CodexOp =
  | { op: "session"; id: string }
  | { op: "assistant"; text: string }
  | { op: "tool"; key: string; name: ToolName; args: Record<string, string>; status: "running" | "ok" | "error"; output?: string }
  | { op: "error"; text: string };

interface Item {
  id?: string;
  type?: string;
  text?: string;
  command?: string;
  aggregated_output?: string;
  exit_code?: number | null;
  status?: string;
  changes?: { path?: string; kind?: string }[];
  message?: string;
  severity?: string;
}

/** `/bin/zsh -lc 'cmd'` / `-lc "cmd"` / `-lc cmd` (zsh, bash, sh) → `cmd`. */
export function unwrapShell(c: string): string {
  const m = /^\S*(?:zsh|bash|sh)\s+-l?c\s+([\s\S]+)$/.exec(c.trim());
  if (!m) return c;
  const body = m[1]!;
  const q = body[0];
  if ((q === "'" || q === '"') && body.endsWith(q) && body.length > 1) {
    const inner = body.slice(1, -1);
    return q === "'" ? inner.replace(/'\\''/g, "'") : inner.replace(/\\(["\\$`])/g, "$1");
  }
  return body;
}
const unwrap = unwrapShell;

/** Terminal colour/cursor escape sequences (Godot and other CLIs print them). */
const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007/g, "");

const rel = (p: string, root: string) => {
  const r = root.replace(/[\\/]+$/, "");
  return p.startsWith(r + "/") || p.startsWith(r + "\\") ? p.slice(r.length + 1) : p;
};

const FILE_TOOL: Record<string, ToolName> = { add: "write_file", delete: "delete_file", update: "edit_file" };

export function codexOps(line: string, root: string): CodexOp[] {
  let ev: { type?: string; thread_id?: string; item?: Item; message?: string; error?: { message?: string } };
  try {
    ev = JSON.parse(line);
  } catch {
    return [];
  }
  switch (ev.type) {
    case "thread.started":
      return ev.thread_id ? [{ op: "session", id: ev.thread_id }] : [];
    case "error":
      return ev.message ? [{ op: "error", text: ev.message }] : [];
    case "turn.failed":
      return [{ op: "error", text: ev.error?.message ?? "Codex no pudo completar el turno" }];
    case "item.started":
    case "item.completed":
      break;
    default:
      return [];
  }
  const it = ev.item ?? {};
  const done = ev.type === "item.completed";
  switch (it.type) {
    case "agent_message":
      return done && it.text?.trim() ? [{ op: "assistant", text: it.text }] : [];
    case "command_execution": {
      const base = { op: "tool" as const, key: it.id ?? "cmd", name: "run_command" as ToolName, args: { command: unwrap(it.command ?? "") } };
      if (!done && it.status === "in_progress") return [{ ...base, status: "running" }];
      const ok = it.exit_code === 0 && it.status !== "failed";
      return [{ ...base, status: ok ? "ok" : "error", output: `exit ${it.exit_code ?? "?"}\n${stripAnsi(it.aggregated_output ?? "")}` }];
    }
    case "file_change":
      return (it.changes ?? []).map((c, i) => ({
        op: "tool" as const,
        key: `${it.id ?? "fc"}:${i}`,
        name: FILE_TOOL[c.kind ?? "update"] ?? "edit_file",
        args: { path: rel(c.path ?? "", root) },
        status: !done ? "running" : it.status === "failed" ? "error" : "ok",
      }));
    case "error":
      return it.severity === "warning" || !it.message ? [] : [{ op: "error", text: it.message }];
    default:
      return [];
  }
}
