import { Gauge, Sparkles, Zap } from "lucide-react";
import { useEffect } from "react";
import { resolveModel, type Role } from "../../features/agents/roles";
import { useCodexStatus } from "../../features/chat/codexStatus";
import { effortOptions, type Engine } from "../../features/chat/effort";
import { ENGINES, ENGINE_ORDER, engineName, isClaude } from "../../features/chat/engine";
import { useEngines } from "../../features/chat/engines";
import { useSettings } from "../../stores/settingsStore";
import { ENGINE_ICON } from "../settings/EngineSection";
import { Select } from "../ui/Select";
import { ClaudeModelPicker, CodexModelPicker, ModelPicker } from "./ModelPickers";

interface Props {
  engine: Engine;
  onEngine: (e: Engine) => void;
  role: Role;
  agentId: string;
  efforts?: Record<string, string>;
  onEffort: (key: string, value: string) => void;
  /** The engine can't change now (a turn is running). */
  locked?: boolean;
}

/** Engine, model, reasoning effort and speed: the same controls wherever work is handed to the AI. */
export function EngineControls({ engine, onEngine, role, agentId, efforts, onEffort, locked }: Props) {
  const engines = useEngines();
  useEffect(() => { if (!engines.loaded) void engines.refresh(); }, [engines.loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const connected = ENGINE_ORDER.filter((e) => engines.byEngine[e]?.ready);
  const models = useSettings((s) => s.models);
  const codexModel = useSettings((s) => s.codexModel);
  const claudeModel = useSettings((s) => s.claudeModel);
  const claudeModels = useSettings((s) => s.claudeModels);
  const status = useCodexStatus((s) => s.status);
  const apiModel = resolveModel({ role }, models);
  const effort = effortOptions(engine, engine === "codex" ? codexModel : isClaude(engine) ? claudeModels[role] || claudeModel : apiModel, agentId, status, efforts);
  const fast = !!effort.choice.fast;
  // Astra PRO = the model's top reasoning level, shown as a golden "PRO" at the end of the effort list.
  const proTop = effort.levels[effort.levels.length - 1];
  return (
    <>
      <div className="composer-model">
        <Select
          ariaLabel="Motor del asistente"
          value={engine}
          disabled={locked || connected.length < 2}
          className="composer-engine"
          options={(connected.length ? connected : [engine]).map((e) => {
            const Icon = ENGINE_ICON[e];
            return { value: e, label: engineName(e), icon: <Icon size={13} />, hint: engines.byEngine[e]?.ready ? (ENGINES[e].access === "account" ? "Tu cuenta" : "API key") : "Sin conectar" };
          })}
          onChange={(v) => onEngine(v as Engine)}
        />
        {engine === "codex" ? <CodexModelPicker /> : isClaude(engine) ? <ClaudeModelPicker role={role} /> : <ModelPicker role={role} current={apiModel} />}
        <Select className="composer-effort" ariaLabel="Esfuerzo de razonamiento" value={effort.value}
          disabled={!effort.levels.length}
          options={[{ value: "", icon: <Gauge size={14} />, label: effort.fallback ? `Auto · ${effort.fallback}` : effort.levels.length || (engine === "codex" && !status) ? "Auto" : "No aplica", hint: "Predeterminado" },
            ...effort.levels.map((value) => value === proTop
              ? { value, label: "PRO", icon: <Sparkles size={14} className="text-amber-400" />, labelClass: "pro-gold font-semibold tracking-wide", hint: `máx · ${value}` }
              : { value, label: value, icon: <Gauge size={14} /> })]}
          onChange={(v) => onEffort(effort.key, v)} />
      </div>
      {!isClaude(engine) && <button type="button" disabled={!effort.canFast} aria-pressed={fast}
        aria-label={fast ? "Velocidad rápida" : "Velocidad estándar"}
        title={!effort.canFast ? "Modo rápido no disponible para este modelo" : fast ? "Volver a velocidad estándar" : "Activar modo rápido · Mayor consumo de cuota o coste"}
        onClick={() => onEffort(effort.speedKey, fast ? "default" : "fast")}
        className="flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-xs text-muted hover:bg-surface-2 aria-pressed:bg-amber-400/10 aria-pressed:text-amber-400 disabled:opacity-40">
        <Zap size={14} fill={fast ? "currentColor" : "none"} />
        <span className="composer-speed">{fast ? "Rápida" : "Estándar"}</span>
      </button>}
    </>
  );
}
