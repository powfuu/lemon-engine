import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { ROLES, ROLE_LABEL } from "../../features/agents/roles";
import { defaultModel, modelOptions } from "../../features/agents/models";
import { useAccountModels } from "../../features/agents/accountModels";
import { useSettings } from "../../stores/settingsStore";
import { Select } from "../ui/Select";
import { Row } from "./rows";

export function ModelsSection() {
  const models = useSettings((s) => s.models);
  const set = useSettings((s) => s.set);
  const { ids, error, busy, load } = useAccountModels();
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!loaded && ids === null) { setLoaded(true); void load(); }
  }, [loaded, ids, load]);

  // Replace saved ids that the account doesn't offer with the default (Astra or the first one).
  useEffect(() => {
    if (!ids) return;
    const next = { ...models };
    let changed = false;
    for (const r of ROLES) {
      const pick = defaultModel(modelOptions(ids, r), models[r]);
      if (pick !== models[r]) { next[r] = pick; changed = true; }
    }
    if (changed) set("models", next);
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <Row
        label="Modelos de tu cuenta de OpenAI"
        hint={error ? `No se pudieron cargar: ${error}` : ids ? `${ids.length} modelos disponibles. Por defecto se usa Astra si tu cuenta lo tiene.` : "Cargando…"}
      >
        <button
          type="button"
          disabled={busy}
          onClick={() => void load()}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-surface-2 px-3 text-[12.5px] text-fg hover:bg-line disabled:opacity-50"
        >
          <RefreshCw size={13} className={busy ? "animate-spin" : undefined} />
          Actualizar
        </button>
      </Row>
      {ROLES.map((r) => {
        const options = ids ? modelOptions(ids, r) : [];
        return (
          <Row key={r} label={ROLE_LABEL[r]} hint={r === "sprites" ? "Modelo de imagen para generar sprites y arte." : undefined}>
            <Select
              ariaLabel={`Modelo para ${ROLE_LABEL[r]}`}
              className="w-60"
              disabled={!options.length}
              value={models[r]}
              options={(options.length ? options : [models[r]]).map((id) => ({ value: id, label: id }))}
              onChange={(v) => set("models", { ...models, [r]: v })}
            />
          </Row>
        );
      })}
    </>
  );
}
