import { useEffect } from "react";
import { useSettings } from "../../stores/settingsStore";
import { useAccountModels } from "../../features/agents/accountModels";
import { modelOptions } from "../../features/agents/models";
import { useCodexStatus } from "../../features/chat/codexStatus";
import { Select } from "../ui/Select";

/** Codex engine: models the user's ChatGPT plan allows (from Codex's own cache). */
export function CodexModelPicker() {
  const value = useSettings((s) => s.codexModel);
  const { status, load } = useCodexStatus();
  useEffect(() => { if (!status) void load(); }, [status, load]);
  const def = `Codex${status?.defaultModel ? ` · ${status.defaultModel}` : ""}`;
  return (
    <Select
      ariaLabel="Modelo de Codex"
      className="composer-model-name"
      value={value}
      options={[{ value: "", label: def }, ...(status?.models ?? []).map((m) => ({ value: m, label: `Codex · ${m}` }))]}
      onChange={(v) => useSettings.getState().set("codexModel", v)}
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

