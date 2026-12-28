/**
 * Background worker conversations (Motor Drive AI waves, Intelligent Plus studies): a fresh
 * conversation each time, with the AI and model of the active chat, at the deepest reasoning
 * effort the engine offers (a worker is left alone for long; shallow turns made it useless).
 */
import { useChats } from "./chatStore";
import { useUi } from "../../stores/uiStore";
import { useSettings } from "../../stores/settingsStore";
import { usableEngine } from "./engines";
import { engineModel } from "./engine";
import { effortOptions } from "./effort";
import { useCodexStatus } from "./codexStatus";
import { findAgent } from "../agents/seed";

/** Deepest useful level: xhigh when offered (max is slower without being better for long runs). */
export function deepest(levels: string[]): string | undefined {
  return levels.includes("xhigh") ? "xhigh" : levels.at(-1);
}

export async function newWorkerThread(projectId: string, title: string): Promise<string> {
  const chats = useChats.getState();
  const cur = chats.threads[useUi.getState().activeThread[projectId] ?? ""];
  const id = chats.newThread(projectId, cur?.agentId ?? "general", { title, worker: true });
  if (cur?.engine) chats.setEngine(id, cur.engine);
  if (!useCodexStatus.getState().status) await useCodexStatus.getState().load().catch(() => undefined);
  const t = useChats.getState().threads[id]!;
  const settings = useSettings.getState();
  const engine = usableEngine(t.engine, settings.engine);
  const model = engineModel(engine, findAgent(t.agentId), settings);
  const o = effortOptions(engine, model, t.agentId, useCodexStatus.getState().status, cur?.efforts);
  const level = deepest(o.levels);
  if (level) chats.setEffort(id, o.key, level);
  return id;
}

/** "Codex · gpt-6.3-astra · esfuerzo xhigh", for the UI before a run starts. */
export function workerEngineLabel(projectId: string): string {
  const chats = useChats.getState();
  const cur = chats.threads[useUi.getState().activeThread[projectId] ?? ""];
  const settings = useSettings.getState();
  const engine = usableEngine(cur?.engine, settings.engine);
  const model = engineModel(engine, findAgent(cur?.agentId ?? "general"), settings);
  const o = effortOptions(engine, model, cur?.agentId ?? "general", useCodexStatus.getState().status, cur?.efforts);
  const name = engine === "codex" ? "Codex (ChatGPT)" : engine === "claude" ? "Claude Code" : engine === "claudeApi" ? "Claude (API)" : "OpenAI (API)";
  const lvl = deepest(o.levels);
  return [name, o.choice.model, lvl && `esfuerzo ${lvl}`].filter(Boolean).join(" · ");
}
