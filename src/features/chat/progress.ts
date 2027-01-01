import type { ChatMessage, ChatThread } from "./chatStore";

const TOOL: Record<string, string> = {
  list_files: "listando archivos",
  read_file: "leyendo",
  search_files: "buscando",
  write_file: "escribiendo",
  edit_file: "editando",
  delete_file: "borrando",
  run_command: "ejecutando",
  git: "git",
  generate_image: "generando imagen",
  view_image: "mirando una imagen",
};

/** What the running turn is doing. There is no real percent: the model does not know how much is left. */
export function turnProgress(thread: ChatThread | undefined): { step: number; label: string; since: number } | null {
  if (!thread?.busy) return null;
  const turn = thread.turns.at(-1);
  const tools = thread.messages.filter((m): m is Extract<ChatMessage, { kind: "tool" }> => m.kind === "tool" && m.turnId === turn?.id);
  const running = [...tools].reverse().find((m) => m.status === "running");
  const path = running && typeof running.args.path === "string" ? running.args.path.split("/").pop() : "";
  const cmd = running?.name === "run_command" && typeof running.args.command === "string" ? running.args.command.split(/\s+/)[0] : "";
  const what = running ? TOOL[running.name] ?? running.name : tools.length ? "siguiente paso" : "empezando";
  const detail = path || cmd;
  return { step: Math.max(1, tools.length), label: detail ? `${what} ${detail}` : what, since: turn?.startedAt ?? Date.now() };
}
