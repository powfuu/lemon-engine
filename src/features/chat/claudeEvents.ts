/**
 * Translates Claude Code `--output-format stream-json` events (one JSON object per line) into the
 * same chat operations Codex produces, so a Claude turn looks like an Astra one: assistant text,
 * command cards, file-edit cards, errors, plus the account's usage windows.
 */
import type { CodexOp } from "./codexEvents";
import type { ToolName } from "./tools";

/** One usage window from Claude's `rate_limit_event` (utilization 0..1, reset in Unix seconds). */
export interface ClaudeWindow { utilization: number; resetsAt: number }
export interface ClaudeLimits { fiveHour?: ClaudeWindow; sevenDay?: ClaudeWindow; status?: string; updatedAt: string }

export type ClaudeOp = CodexOp | { op: "limits"; limits: ClaudeLimits };

interface Block { type?: string; text?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; is_error?: boolean }
interface Event {
  type?: string;
  subtype?: string;
  session_id?: string;
  is_error?: boolean;
  result?: string;
  message?: { content?: Block[] | string };
  rate_limit_info?: { status?: string; unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }> };
  written_at?: string;
}

const rel = (p: string, root: string) => {
  const norm = (s: string) => s.replace(/\\/g, "/").replace(/\/+$/, "");
  const r = norm(root);
  const q = norm(p);
  return q.toLowerCase().startsWith(r.toLowerCase() + "/") ? q.slice(r.length + 1) : q;
};
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : JSON.stringify(v));

/** Claude Code tool → the card the chat already knows, with the args that card shows. */
function card(name: string, input: Record<string, unknown>, root: string): { name: ToolName; args: Record<string, string> } {
  const path = rel(str(input.file_path ?? input.notebook_path ?? input.path ?? ""), root);
  switch (name) {
    case "Bash":
    case "PowerShell":
      return { name: "run_command", args: { command: str(input.command) } };
    case "Write":
      return { name: "write_file", args: { path } };
    case "Edit":
      return { name: "edit_file", args: { path, old: str(input.old_string), new: str(input.new_string) } };
    case "MultiEdit":
    case "NotebookEdit":
      return { name: "edit_file", args: { path } };
    case "Read":
      return { name: "read_file", args: { path } };
    case "Glob":
    case "LS":
      return { name: "list_files", args: { path: path || str(input.pattern) } };
    case "Grep":
      return { name: "search_files", args: { query: str(input.pattern), path } };
    default:
      return { name: "run_command", args: { command: `${name} ${str(input)}`.trim() } };
  }
}

const resultText = (c: unknown): string =>
  Array.isArray(c) ? c.map((b: Block) => (b?.type === "text" ? b.text ?? "" : "")).join("\n") : str(c);

/** Stateful: a tool result only carries the tool id, so the parser remembers each tool_use. */
export function claudeParser(root: string) {
  const tools = new Map<string, { name: ToolName; args: Record<string, string> }>();
  return (line: string): ClaudeOp[] => {
    let ev: Event;
    try {
      ev = JSON.parse(line);
    } catch {
      return [];
    }
    switch (ev.type) {
      case "system":
        return ev.subtype === "init" && ev.session_id ? [{ op: "session", id: ev.session_id }] : [];
      case "rate_limit_event": {
        const w = ev.rate_limit_info?.unifiedWindows ?? {};
        const win = (k: string) => (w[k] && typeof w[k]!.utilization === "number" ? { utilization: w[k]!.utilization!, resetsAt: w[k]!.resetsAt ?? 0 } : undefined);
        return [{ op: "limits", limits: { fiveHour: win("five_hour"), sevenDay: win("seven_day"), status: ev.rate_limit_info?.status, updatedAt: ev.written_at ?? new Date().toISOString() } }];
      }
      case "assistant": {
        const content = Array.isArray(ev.message?.content) ? ev.message!.content : [];
        const ops: ClaudeOp[] = [];
        for (const b of content) {
          if (b.type === "text" && b.text?.trim()) ops.push({ op: "assistant", text: b.text });
          else if (b.type === "tool_use" && b.id) {
            const c = card(b.name ?? "", b.input ?? {}, root);
            tools.set(b.id, c);
            ops.push({ op: "tool", key: b.id, ...c, status: "running" });
          }
        }
        return ops;
      }
      case "user": {
        const content = Array.isArray(ev.message?.content) ? ev.message!.content : [];
        return content.flatMap((b): ClaudeOp[] => {
          if (b.type !== "tool_result" || !b.tool_use_id) return [];
          const c = tools.get(b.tool_use_id) ?? { name: "run_command" as ToolName, args: {} };
          return [{ op: "tool", key: b.tool_use_id, ...c, status: b.is_error ? "error" : "ok", output: resultText(b.content).slice(0, 8000) }];
        });
      }
      case "result":
        return ev.is_error || (ev.subtype && ev.subtype !== "success")
          ? [{ op: "error", text: ev.result?.trim() || `Claude no pudo completar el turno (${ev.subtype ?? "error"})` }]
          : [];
      default:
        return [];
    }
  };
}
