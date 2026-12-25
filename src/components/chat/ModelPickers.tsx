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

// Predeterminado + the current specific versions. Update by hand when new models ship; Claude
// Code's catalog fills in the rest automatically (deduped).
export const CLAUDE_MODELS = [
  { value: "", label: "Predeterminado" },
  { value: "claude-opus-5-6", label: "Opus 5.6" },
  { value: "claude-sonnet-5-6", label: "Sonnet 5.6" },
  { value: "claude-opus-5-5", label: "Opus 5.5" },
  { value: "claude-sonnet-5-5", label: "Sonnet 5.5" },
  { value: "claude-haiku-5-5", label: "Haiku 5.5" },
  { value: "claude-fable-5-2", label: "Fable 5.2" },
];

/** Old alias values → the latest specific id, so saved "opus"/"sonnet"/"haiku" don't orphan. */
export const CLAUDE_ALIAS: Record<string, string> = {
  opus: "claude-opus-5-6",
  sonnet: "claude-sonnet-5-6",
  haiku: "claude-haiku-5-5",
};

/** The base list plus any extra models from Claude Code's catalog (de-duplicated by id). */
export function claudeModelOptions(models: ClaudeModel[] | null) {
  const known = new Set(CLAUDE_MODELS.map((m) => m.value));
  const extra = (models ?? []).filter((m) => !known.has(m.id)).map((m) => ({ value: m.id, label: m.name }));
  return [...CLAUDE_MODELS, ...extra];
}

/** Claude model for this task type: General sets the default, other tasks their own (Ajustes → Modelos). */
export function ClaudeModelPicker({ role }: { role: Role }) {
  const general = useSettings((s) => s.claudeModel);
  const own = useSettings((s) => s.claudeModels[role]);
  const { models, load } = useClaudeModels();
  useEffect(() => { if (models === null) void load(); }, [models, load]);
  // One-time: move any saved alias ("opus"…) to its specific id so it matches the version list.
  useEffect(() => {
    const s = useSettings.getState();
    if (CLAUDE_ALIAS[s.claudeModel]) s.set("claudeModel", CLAUDE_ALIAS[s.claudeModel]!);
    const roles = Object.entries(s.claudeModels);
    if (roles.some(([, v]) => v && CLAUDE_ALIAS[v])) {
      s.set("claudeModels", Object.fromEntries(roles.map(([k, v]) => [k, (v && CLAUDE_ALIAS[v]) || v])));
    }
  }, []);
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

