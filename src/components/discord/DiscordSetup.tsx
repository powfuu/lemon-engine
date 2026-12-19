import { useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useDiscord } from "../../features/discord/discord";
import { inviteUrl } from "../../features/discord/discordParse";
import { secretPresent } from "../../services/secrets";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";

function Step({ n, done, active, title, children }: { n: number; done: boolean; active: boolean; title: string; children?: React.ReactNode }) {
  return (
    <li className={cn("flex gap-3", !active && !done && "opacity-50")}>
      <span className={cn("mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold", done ? "bg-success/20 text-success" : active ? "bg-fg text-bg" : "bg-surface-2 text-muted")}>
        {done ? <Check size={12} /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn("text-[13px] font-medium", done ? "text-muted" : "text-fg")}>{title}</div>
        {active && children && <div className="mt-2 flex flex-col gap-2">{children}</div>}
      </div>
    </li>
  );
}

const btn = "flex h-8 w-fit items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium";

/** Guided Discord connection: token → invite the bot → pick the server. */
export function DiscordSetup() {
  const { connected, botName, botId, guilds, guildId, error } = useDiscord();
  const [token, setToken] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void secretPresent("discord").then(setSaved, () => setSaved(false)); }, [connected]);

  const run = async (fn: () => Promise<unknown>, fail: string) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast({ kind: "error", title: fail, detail: String(e) });
    } finally {
      setBusy(false);
    }
  };
  const d = useDiscord.getState();
  const step = !connected ? 1 : !guilds.length ? 2 : !guildId ? 3 : 4;

  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto flex max-w-md flex-col gap-4 px-5 py-6">
        <div>
          <div className="text-[14px] font-semibold text-fg">Conectar Discord</div>
          <div className="mt-0.5 text-[12px] text-muted">Solo lectura: Lemon Engine lee los canales del equipo, nunca escribe.</div>
        </div>
        <ol className="flex flex-col gap-4">
          <Step n={1} done={connected} active={step === 1} title={connected ? `Bot conectado: ${botName}` : "Token del bot"}>
            {saved ? (
              <>
                <p className="text-[12px] text-muted">Hay un token guardado. Compruébalo o pega uno nuevo.</p>
                <button disabled={busy} onClick={() => void run(() => d.reconnect(), "El token guardado no funciona")} className={cn(btn, "bg-fg text-bg disabled:opacity-50")}>
                  {busy && <Loader2 size={13} className="animate-spin" />} Usar el token guardado
                </button>
              </>
            ) : (
              <p className="text-[12px] text-muted">
                En el portal de desarrolladores de Discord → tu aplicación → <b className="text-fg-2">Bot</b> → <b className="text-fg-2">Reset Token</b>, copia el token y pégalo aquí.
              </p>
            )}
            <div className="flex gap-2">
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && token.trim() && void run(() => d.connect(token.trim()).then(() => setToken("")), "No se pudo conectar")}
                placeholder="Pega el token del bot"
                aria-label="Token del bot de Discord"
                className="h-8 min-w-0 flex-1 rounded-lg bg-bg px-2.5 font-mono text-[12px] text-fg outline-none focus:ring-1 focus:ring-fg-2/50"
              />
              <button disabled={busy || !token.trim()} onClick={() => void run(() => d.connect(token.trim()).then(() => setToken("")), "No se pudo conectar")} className={cn(btn, "bg-fg text-bg disabled:opacity-40")}>Conectar</button>
            </div>
            <button onClick={() => void openUrl("https://discord.com/developers/applications")} className="flex w-fit items-center gap-1 text-[12px] text-accent hover:underline">Abrir el portal de desarrolladores <ExternalLink size={11} /></button>
          </Step>

          <Step n={2} done={guilds.length > 0} active={step === 2} title={guilds.length ? `En ${guilds.length} ${guilds.length === 1 ? "servidor" : "servidores"}` : "Invitar el bot a tu servidor"}>
            <p className="text-[12px] text-muted">Abre la invitación, elige tu servidor y autoriza. Solo pide ver canales y leer el historial.</p>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => void openUrl(inviteUrl(botId))} className={cn(btn, "bg-fg text-bg")}>Invitar a mi servidor <ExternalLink size={12} /></button>
              <button disabled={busy} onClick={() => void run(() => d.reconnect(), "No se pudo comprobar")} className={cn(btn, "text-fg-2 hover:bg-surface-2")}>
                {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={12} />} Ya lo invité
              </button>
            </div>
          </Step>

          <Step n={3} done={!!guildId} active={step === 3} title={guildId ? `Servidor: ${guilds.find((g) => g.id === guildId)?.name ?? guildId}` : "Elegir el servidor"}>
            {guilds.map((g) => (
              <button key={g.id} onClick={() => void run(() => d.saveGuildId(g.id), "No se pudo leer el servidor")} className="flex items-center gap-2 rounded-lg bg-surface px-3 py-2 text-left text-[12.5px] text-fg hover:bg-surface-2">
                <span className="grid h-6 w-6 place-items-center rounded-md bg-surface-2 text-[11px] font-semibold">{g.name.slice(0, 1).toUpperCase()}</span>
                {g.name}
              </button>
            ))}
          </Step>
        </ol>

        {connected && (
          <div className="rounded-lg bg-surface/60 p-3 text-[11.5px] leading-relaxed text-muted">
            <b className="text-fg-2">Importante:</b> para leer el texto de los mensajes, activa <b className="text-fg-2">Message Content Intent</b> en el portal → tu aplicación → Bot → Privileged Gateway Intents.
            <button onClick={() => void openUrl(`https://discord.com/developers/applications/${botId}/bot`)} className="ml-1 inline-flex items-center gap-1 text-accent hover:underline">Abrir <ExternalLink size={10} /></button>
          </div>
        )}
        {error && <p className="selectable text-[12px] text-error">{error}</p>}
      </div>
    </div>
  );
}
