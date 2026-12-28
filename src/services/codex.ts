import { Channel, invoke } from "@tauri-apps/api/core";

export interface CodexStatus {
  path: string | null;
  version: string | null;
  login: "chatgpt" | "apikey" | "none";
  models: string[];
  defaultModel: string | null;
  defaultEffort: string | null;
  efforts: Record<string, { fast: boolean; levels: string[]; default: string | null }>;
}
export interface LimitWindow { usedPercent: number; windowMinutes: number; resetsAt: number }
export interface CodexLimits { plan: string | null; primary: LimitWindow | null; secondary: LimitWindow | null; sessionTokens: number; updatedAt: string | null }
export interface CodexExit { code: number | null; killed: boolean; stderr: string }
export interface CodexRunArgs { runId: string; root: string; studio: string | null; prompt: string; images: string[]; model: string | null; effort?: string; fast?: boolean; session: string | null; godot?: string | null; preview?: string | null; imageModel?: string | null }

/** OpenAI's Codex CLI signed in with the user's ChatGPT plan (src-tauri/src/commands/codex.rs). */
export const codex = {
  status: () => invoke<CodexStatus>("codex_status"),
  login: () => invoke<void>("codex_login"),
  run: (args: CodexRunArgs, onLine: (line: string) => void) => {
    const ch = new Channel<string>();
    ch.onmessage = onLine;
    return invoke<CodexExit>("codex_run", { args, onEvent: ch });
  },
  kill: (runId: string) => invoke<void>("codex_kill", { runId }),
  limits: () => invoke<CodexLimits | null>("codex_limits"),
};
