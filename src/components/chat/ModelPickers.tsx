import { useEffect } from "react";
import { useSettings } from "../../stores/settingsStore";
import { useAccountModels } from "../../features/agents/accountModels";
import { useClaudeModels, type ClaudeModel } from "../../features/agents/claudeModels";
import { modelOptions } from "../../features/agents/models";
import { useCodexStatus } from "../../features/chat/codexStatus";
import { Select } from "../ui/Select";
import type { Role } from "../../features/agents/roles";

/** Codex engine: models the user's ChatGPT plan allows (from Codex's own cache). */
export function CodexModelPicker() {
  const value = useSettings((s) => s.codexModel);
  const { status, load } = useCodexStatus();
  useEffect(() => { if (!status) void load(); }, [status, load]);
  const def = status?.defaultModel ? `Predeterminado · ${status.defaultModel}` : "Predeterminado";
  return (
    <Select
      ariaLabel="Modelo de Codex"
      className="composer-model-name"
      value={value}
      options={[{ value: "", label: def }, ...(status?.models ?? []).map((m) => ({ value: m, label: m }))]}
      onChange={(v) => useSettings.getState().set("codexModel", v)}
    />
  );
}

/** Base aliases — always the latest of each family in Claude Code. */
export const CLAUDE_MODELS = [
  { value: "", label: "Predeterminado" },
  { value: "opus", label: "Opus" },
  { value: "sonnet", label: "Sonnet" },
  { value: "haiku", label: "Haiku" },
];

/** Aliases plus the exact models the Anthropic key exposes (newest first) — new releases show up. */
export function claudeModelOptions(models: ClaudeModel[] | null) {
  return [...CLAUDE_MODELS, ...(models ?? []).map((m) => ({ value: m.id, label: m.name }))];
}

/** Claude model for this task type: General sets the default, other tasks their own (Ajustes → Modelos). */
export function ClaudeModelPicker({ role }: { role: Role }) {
  const general = useSettings((s) => s.claudeModel);
  const own = useSettings((s) => s.claudeModels[role]);
  const { models, load } = useClaudeModels();
  useEffect(() => { if (models === null) void load(); }, [models, load]);
  const value = role === "general" ? general : own || general;
  const options = claudeModelOptions(models);
  // Keep the current choice visible even if it's not in the (still loading) list.
  const list = value && !options.some((o) => o.value === value) ? [...options, { value, label: value }] : options;
  return (
    <Select
      ariaLabel="Modelo de Claude"
      className="composer-model-name"
      value={value}
      options={list}
      onChange={(v) => {
        const s = useSettings.getState();
        if (role === "general") s.set("claudeModel", v);
        else s.set("claudeModels", { ...s.claudeModels, [role]: v });
      }}
    />
  );
}

export function ModelPicker({ role, current }: { role: Parameters<typeof modelOptions>[1]; current: string }) {
  const { ids, load } = useAccountModels();
  useEffect(() => { if (ids === null) void load(); }, [ids, load]);
  const options = ids ? modelOptions(ids, role) : [];
  const list = options.includes(current) ? options : [current, ...options];
  return (
    <Select
      ariaLabel="Modelo"
      className="composer-model-name"
      value={current}
      options={list.map((id) => ({ value: id, label: id }))}
      onChange={(v) => { const s = useSettings.getState(); s.set("models", { ...s.models, [role]: v }); }}
    />
  );
}

