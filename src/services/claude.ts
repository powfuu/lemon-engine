import { invoke } from "@tauri-apps/api/core";

export interface ClaudeStatus {
  path: string | null;
  version: string | null;
  loggedIn: boolean;
  email: string | null;
  plan: string | null;
}

/** Anthropic's Claude Code CLI signed in with the user's account (src-tauri/src/commands/claude.rs). */
export const claude = {
  status: () => invoke<ClaudeStatus>("claude_status"),
  login: () => invoke<void>("claude_login"),
  run: (prompt: string, model: string | null, cwd: string | null) => invoke<string>("claude_run", { prompt, model, cwd }),
};
