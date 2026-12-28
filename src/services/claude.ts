import { Channel, invoke } from "@tauri-apps/api/core";

export interface ClaudeStatus {
  path: string | null;
  version: string | null;
  loggedIn: boolean;
  email: string | null;
  plan: string | null;
}
export interface ClaudeExit { code: number | null; killed: boolean; stderr: string }
export interface ClaudeRunArgs { runId: string; root: string; studio: string | null; prompt: string; images: string[]; model: string | null; effort: string | null; session: string | null; apiKey: boolean; godot?: string | null; preview?: string | null; imageModel?: string | null }

/** Anthropic's Claude Code CLI signed in with the user's account (src-tauri/src/commands/claude.rs). */
export const claude = {
  status: () => invoke<ClaudeStatus>("claude_status"),
  login: () => invoke<void>("claude_login"),
  /** One streamed turn; `onLine` gets every stream-json event. */
  run: (args: ClaudeRunArgs, onLine: (line: string) => void) => {
    const ch = new Channel<string>();
    ch.onmessage = onLine;
    return invoke<ClaudeExit>("claude_run", { args, onEvent: ch });
  },
  kill: (runId: string) => invoke<void>("claude_kill", { runId }),
};
