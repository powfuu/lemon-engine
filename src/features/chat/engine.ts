/**
 * Several engines (OpenAI API, ChatGPT via Codex, Claude via Claude Code) can be signed in at
 * once and each chat picks its own. When a chat switches engine, the new one has not seen the
 * turns the others answered, so it gets them as a short transcript before the new message.
 */
import type { Engine } from "./effort";
import type { Role } from "../agents/roles";

export type Provider = "openai" | "anthropic";
export type Access = "account" | "token";

/** Every engine is a provider reached through an account (plan limits) or a token (pay per use). */
export const ENGINES: Record<Engine, { provider: Provider; access: Access; label: string; name: string }> = {
  codex: { provider: "openai", access: "account", label: "ChatGPT", name: "Cuenta de ChatGPT" },
  claude: { provider: "anthropic", access: "account", label: "Claude", name: "Cuenta de Claude" },
  api: { provider: "openai", access: "token", label: "OpenAI", name: "API key de OpenAI" },
  claudeApi: { provider: "anthropic", access: "token", label: "Claude", name: "API key de Anthropic" },
};
export const ENGINE_LABEL: Record<Engine, string> = Object.fromEntries(Object.entries(ENGINES).map(([k, v]) => [k, v.label])) as Record<Engine, string>;
export const ACCESS_LABEL: Record<Access, string> = { account: "Con tu cuenta", token: "Con API key" };
export const isClaude = (e: Engine) => ENGINES[e].provider === "anthropic";

interface Settings { engine: Engine; codexModel: string; claudeModel: string; claudeModels: Partial<Record<Role, string>>; models: Record<Role, string> }

/** The chat's own engine, else the default from Ajustes. */
export const threadEngine = (thread: { engine?: Engine } | undefined, settings: { engine: Engine }): Engine => thread?.engine ?? settings.engine;

/** Accounts first (no extra cost), then tokens. */
export const ENGINE_ORDER: readonly Engine[] = ["claude", "codex", "claudeApi", "api"];

/**
 * Engine a chat uses given which ones are connected: its own choice when connected, else the
 * default, else the first connected one. With nothing connected it keeps the choice (the chat
 * then explains how to connect it).
 */
export function pickEngine(own: Engine | undefined, fallback: Engine, ready: Partial<Record<Engine, boolean>>): Engine {
  if (own && ready[own]) return own;
  if (ready[fallback]) return fallback;
  return ENGINE_ORDER.find((e) => ready[e]) ?? own ?? fallback;
}

/** Model an engine uses for a task: Codex has one; Claude per task (falls back to General); API per role/agent. */
export function engineModel(engine: Engine, agent: { role: Role; model?: string }, s: Settings): string {
  if (engine === "codex") return s.codexModel;
  if (isClaude(engine)) return s.claudeModels[agent.role] || s.claudeModel;
  // Same rule as roles.resolveModel: per-agent override > per-role setting > Astra.
  return agent.model?.trim() || s.models[agent.role]?.trim() || "Astra";
}

type Msg =
  | { kind: "user"; text: string; choice?: { engine?: Engine } }
  | { kind: "assistant"; text: string }
  | { kind: string; text?: string };

const MAX_MESSAGES = 24;
const MAX_CHARS = 12_000;

/**
 * Transcript of what `engine` has not seen: every user/assistant message after the last turn it
 * answered itself (all of them if it never answered in this chat). Empty when nothing is missing.
 */
export function engineHandoff(messages: readonly Msg[], engine: Engine): string {
  let last = -1;
  messages.forEach((m, i) => {
    if (m.kind === "user" && (m as { choice?: { engine?: Engine } }).choice?.engine === engine) last = i;
  });
  // Its own turn's answers come right after that user message; skip them.
  let start = last + 1;
  while (last >= 0 && start < messages.length && messages[start]!.kind !== "user") start++;
  const missing = messages.slice(start).filter((m) => (m.kind === "user" || m.kind === "assistant") && m.text?.trim());
  if (!missing.length) return "";
  const lines = missing.slice(-MAX_MESSAGES).map((m) => `${m.kind === "user" ? "Usuario" : "Asistente"}: ${m.text!.trim()}`);
  let body = lines.join("\n\n");
  if (body.length > MAX_CHARS) body = `…${body.slice(-MAX_CHARS)}`;
  return `<conversacion_previa>\nEn este chat respondió antes otro asistente. Esto es lo que se habló y aún no has visto; continúa desde aquí:\n\n${body}\n</conversacion_previa>`;
}

/** "Claude", "ChatGPT", "OpenAI · API key", "Claude · API key": the access shows only for keys. */
export const engineName = (e: Engine) => (ENGINES[e].access === "token" ? `${ENGINES[e].label} · API key` : ENGINES[e].label);
