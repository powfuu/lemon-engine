import { RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { ROLES, ROLE_LABEL, type Role } from "../../features/agents/roles";
import { defaultModel, modelOptions } from "../../features/agents/models";
import { useAccountModels } from "../../features/agents/accountModels";
import { useCodexStatus } from "../../features/chat/codexStatus";
import { useEngines } from "../../features/chat/engines";
import { ACCESS_LABEL, ENGINES, type Access } from "../../features/chat/engine";
import type { Engine } from "../../features/chat/effort";
import { useSettings } from "../../stores/settingsStore";
import { claudeModelOptions } from "../chat/ModelPickers";
import { useClaudeModels } from "../../features/agents/claudeModels";
import { ENGINE_ICON } from "./EngineSection";
import { Select } from "../ui/Select";
import { Row } from "./rows";

/** Model per task for every connected assistant, grouped like Cuentas: by account or by API key. */
export function ModelsSection() {
  const { byEngine, loaded, refresh } = useEngines();
  useEffect(() => { if (!loaded) void refresh(); }, [loaded, refresh]);
  const on = (e: Engine) => !!byEngine[e]?.ready;
  // Claude's models are shared by the account and the key: list them once, under the account if both.
  const groups: Record<Access, { engine: Engine; body: ReactNode }[]> = {
    account: [
      ...(on("codex") ? [{ engine: "codex" as const, body: <CodexModels /> }] : []),
      ...(on("claude") ? [{ engine: "claude" as const, body: <ClaudeModels shared={on("claudeApi")} /> }] : []),
    ],
    token: [
      ...(on("api") ? [{ engine: "api" as const, body: <OpenAIModels /> }] : []),
      ...(on("claudeApi") && !on("claude") ? [{ engine: "claudeApi" as const, body: <ClaudeModels shared={false} /> }] : []),
    ],
  };
  const none = !groups.account.length && !groups.token.length;

  if (!loaded) return <Row label="Comprobando asistentes conectados…"><span /></Row>;
  if (none) {
    return (
      <Row label="Ningún asistente conectado" hint="Conecta tu cuenta de ChatGPT o de Claude, o una API key, en Ajustes → Cuentas. Aquí aparecerán sus modelos.">
        <span />
      </Row>
    );
  }
  return (
    <>
      {(["account", "token"] as const).map((access) => groups[access].length > 0 && (
        <div key={access}>
          <div className="px-4 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">{ACCESS_LABEL[access]}</div>
          {groups[access].map(({ engine, body }) => <Group key={engine} engine={engine}>{body}</Group>)}
        </div>
      ))}
    </>
  );
}

function Group({ engine, children }: { engine: Engine; children: ReactNode }) {
  const Icon = ENGINE_ICON[engine];
  return (
    <div className="border-b border-line-soft last:border-b-0">
      <div className="flex items-center gap-2 px-4 pt-2 text-[12.5px] font-medium text-fg"><Icon size={13} className="text-accent" />{ENGINES[engine].name}</div>
      {children}
    </div>
  );
}

/** OpenAI models offered for a role, or a clear note when the account list is unavailable. */
function OpenAIRoleSelect({ role, ids }: { role: Role; ids: string[] | null }) {
  const models = useSettings((s) => s.models);
  const set = useSettings((s) => s.set);
  const options = ids ? modelOptions(ids, role) : [];
  return (
    <Select
      ariaLabel={`Modelo para ${ROLE_LABEL[role]}`}
      className="w-60"
      disabled={!options.length}
      value={options.length ? models[role] : ""}
      options={options.length ? options.map((id) => ({ value: id, label: id })) : [{ value: "", label: ids ? "Sin modelos disponibles" : "Cargando…" }]}
      onChange={(v) => set("models", { ...models, [role]: v })}
    />
  );
}

function useOpenAIModels() {
  const models = useSettings((s) => s.models);
  const set = useSettings((s) => s.set);
  const account = useAccountModels();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!loaded && account.ids === null) { setLoaded(true); void account.load(); }
  }, [loaded, account]);
  // Replace saved ids that the account doesn't offer with the default (Astra or the first one).
  useEffect(() => {
    if (!account.ids) return;
    const next = { ...models };
    let changed = false;
    for (const r of ROLES) {
      const pick = defaultModel(modelOptions(account.ids, r), models[r]);
      if (pick !== models[r]) { next[r] = pick; changed = true; }
    }
    if (changed) set("models", next);
  }, [account.ids]); // eslint-disable-line react-hooks/exhaustive-deps
  return account;
}

function OpenAIModels() {
  const { ids, error, busy, load } = useOpenAIModels();
  return (
    <>
      <Row label="Modelos de tu cuenta de OpenAI" hint={error ? `No se pudieron cargar: ${error}` : ids ? `${ids.length} modelos disponibles. Por defecto se usa Astra si tu cuenta lo tiene.` : "Cargando…"}>
        <button type="button" disabled={busy} onClick={() => void load()}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-surface-2 px-3 text-[12.5px] text-fg hover:bg-line disabled:opacity-50">
          <RefreshCw size={13} className={busy ? "animate-spin" : undefined} />
          Actualizar
        </button>
      </Row>
      {ROLES.map((r) => (
        <Row key={r} label={ROLE_LABEL[r]} hint={r === "sprites" ? "Modelo de imagen para sprites y arte (con cualquier asistente)." : undefined}>
          <OpenAIRoleSelect role={r} ids={ids} />
        </Row>
      ))}
    </>
  );
}

function CodexModels() {
  const value = useSettings((s) => s.codexModel);
  const set = useSettings((s) => s.set);
  const { status, load } = useCodexStatus();
  useEffect(() => { if (!status) void load(); }, [status, load]);
  return (
    <Row label="Modelo" hint="Codex usa un mismo modelo para todas las tareas: los que tu plan de ChatGPT permite.">
      <Select
        ariaLabel="Modelo de Codex"
        className="w-60"
        value={value}
        disabled={!status}
        options={[{ value: "", label: `Predeterminado${status?.defaultModel ? ` (${status.defaultModel})` : ""}` }, ...(status?.models ?? []).map((m) => ({ value: m, label: m }))]}
        onChange={(v) => set("codexModel", v)}
      />
    </Row>
  );
}

/** Claude model per task (sprites excluded: Claude does not draw). `shared`: the API key uses them too. */
function ClaudeModels({ shared }: { shared: boolean }) {
  const general = useSettings((s) => s.claudeModel);
  const perRole = useSettings((s) => s.claudeModels);
  const set = useSettings((s) => s.set);
  const { models, load } = useClaudeModels();
  useEffect(() => { if (models === null) void load(); }, [models, load]);
  const options = claudeModelOptions(models);
  const generalLabel = options.find((m) => m.value === general)?.label.toLowerCase() ?? (general || "predeterminado");
  return (
    <>
      {ROLES.filter((r) => r !== "sprites").map((r) => {
        const isGeneral = r === "general";
        return (
          <Row key={r} label={ROLE_LABEL[r]} hint={isGeneral ? `El modelo de Claude por defecto; también se elige en el chat.${shared ? " Se usa igual con tu API key de Anthropic." : ""}` : undefined}>
            <Select
              ariaLabel={`Modelo de Claude para ${ROLE_LABEL[r]}`}
              className="w-60"
              value={isGeneral ? general : perRole[r] ?? ""}
              options={isGeneral ? options : [{ value: "", label: `Como General (${generalLabel})` }, ...options.filter((m) => m.value)]}
              onChange={(v) => (isGeneral ? set("claudeModel", v) : set("claudeModels", { ...perRole, [r]: v }))}
            />
          </Row>
        );
      })}
    </>
  );
}
