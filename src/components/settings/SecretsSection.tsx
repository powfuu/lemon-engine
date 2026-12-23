import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useState } from "react";
import { removeSecret, secretPresent, setSecret, type SecretName } from "../../services/secrets";
import { useDiscord } from "../../features/discord/discord";
import { StatusDot } from "../ui/StatusDot";
import { Row } from "./rows";

/** Paste / save / remove one secret kept in the OS keyring. `onChange` runs after each save or removal. */
export function SecretInput({ name, label, onChange }: { name: SecretName; label: string; onChange?: () => void }) {
  const [present, setPresent] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(() => {
    secretPresent(name).then(setPresent, () => setPresent(false));
  }, [name]);
  useEffect(check, [check]);

  const save = async () => {
    if (!value.trim()) return;
    try {
      if (name === "discord") await useDiscord.getState().connect(value.trim()); // validates + stores
      else await setSecret(name, value.trim());
      setValue("");
      setError(null);
    } catch (e) {
      setError(String(e));
    }
    check();
    onChange?.();
  };
  const remove = async () => {
    try {
      if (name === "discord") await useDiscord.getState().disconnect();
      else await removeSecret(name);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
    check();
    onChange?.();
  };

  return (
      <div className="flex flex-col items-end gap-1.5">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="flex items-center gap-1.5 whitespace-nowrap text-[11.5px] text-muted" aria-live="polite">
            <StatusDot status={present ? "running" : "exited"} />
            {present ? "Guardada" : "Sin configurar"}
          </span>
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-label={label}
            placeholder={present ? "••••••••••••" : "Pega aquí"}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void save()}
            className="h-7 w-52 rounded-md bg-bg px-2 font-mono text-[12px] text-fg focus:outline-none focus:ring-1 focus:ring-fg-2"
          />
          <button onClick={() => void save()} disabled={!value.trim()} className="h-7 rounded-md px-3 text-[12px] text-fg hover:bg-surface disabled:opacity-40 bg-surface-2/60">Guardar</button>
          <button onClick={() => void remove()} disabled={!present} className="h-7 rounded-md px-3 text-[12px] text-muted hover:text-fg disabled:opacity-40 bg-surface-2/60">Eliminar</button>
        </div>
        {error && <span className="text-[11.5px] text-error">{error}</span>}
      </div>
  );
}

function SecretRow({ name, label, hint, link }: { name: SecretName; label: string; hint: string; link: { href: string; text: string } }) {
  return (
    <Row label={label} hint={<>{hint}<button type="button" onClick={() => void openUrl(link.href)} className="mt-1 block text-[12px] font-medium text-accent hover:underline">{link.text} ↗</button></>}>
      <SecretInput name={name} label={label} />
    </Row>
  );
}

export function SecretsSection() {
  return (
    <>
      <SecretRow name="discord" label="Token del bot de Discord" hint="Solo lectura de canales. Se guarda en el llavero del sistema." link={{ href: "https://discord.com/developers/applications", text: "Crear el bot y su token en Discord" }} />
    </>
  );
}
