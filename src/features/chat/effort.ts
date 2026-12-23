import type { CodexStatus } from "../../services/codex";

/** api = OpenAI key · codex = ChatGPT account · claude = Claude account · claudeApi = Anthropic key. */
export type Engine = "api" | "codex" | "claude" | "claudeApi";
const isClaude = (e: Engine) => e === "claude" || e === "claudeApi";
export interface RunChoice { engine: Engine; model: string; effort?: string; fast?: boolean }
const standard = ["low", "medium", "high"];
/** Claude Code's `--effort` levels. */
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

function apiLevels(model: string) {
  if (/pro|chat-latest|deep-research|image|audio|realtime/i.test(model)) return [];
  if (/^(astra|gpt-6(?:[.-]|$)|gpt-5\.[2-9])/i.test(model)) return [...standard, "xhigh"];
  if (/^(gpt-5|o[134])/.test(model)) return standard;
  return [];
}

export function effortOptions(engine: Engine, model: string, agent: string, status: CodexStatus | null, saved?: Record<string, string>) {
  const resolved = engine === "codex" ? model || status?.defaultModel || "" : model;
  const key = JSON.stringify([engine, resolved, agent]);
  const meta = engine === "codex" ? status?.efforts[resolved] : undefined;
  const levels = engine === "api" ? apiLevels(model) : isClaude(engine) ? CLAUDE_EFFORTS : meta?.levels ?? (status ? standard : []);
  const fallback = engine === "codex" ? [status?.defaultEffort, meta?.default].find((v) => v && (!meta || levels.includes(v))) : undefined;
  const selected = saved?.[key];
  const value = selected && levels.includes(selected) ? selected : "";
  const speedKey = key + "/speed";
  const canFast = engine === "codex" ? !!meta?.fast : engine === "api" && levels.length > 0 && /^(astra|gpt-[56])/i.test(model);
  const choice: RunChoice = { engine, model: resolved, effort: value || fallback || undefined };
  if (canFast) choice.fast = saved?.[speedKey] === "fast";
  return { speedKey, canFast, key, levels, value, fallback, choice };
}
