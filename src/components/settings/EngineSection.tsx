import { useEffect, useState } from "react";
import { CheckCircle2, ExternalLink, KeyRound, Loader2, LogIn, MessageSquare, RefreshCw, XCircle } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useSettings } from "../../stores/settingsStore";
import { useCodexStatus } from "../../features/chat/codexStatus";
import { codex } from "../../services/codex";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { Select } from "../ui/Select";

const ENGINES = [
  { id: "api", icon: KeyRound, title: "API key de OpenAI", hint: "Predeterminado. Pago por uso en platform.openai.com. Incluye generación de sprites." },
  { id: "codex", icon: MessageSquare, title: "Cuenta de ChatGPT (vía Codex)", hint: "Usa tu plan de ChatGPT con Codex, la herramienta oficial de OpenAI. Sin pago aparte; con los límites de tu plan." },
] as const;

/** Chooses the assistant engine and, for Codex, shows install/sign-in state and its models. */
export function EngineSection() {
  const engine = useSettings((s) => s.engine);
  const codexModel = useSettings((s) => s.codexModel);
  const set = useSettings((s) => s.set);
  const { status, loading, load } = useCodexStatus();
  const [signing, setSigning] = useState(false);
  useEffect(() => { if (engine === "codex" && !status) void load(); }, [engine, status, load]);

  const signIn = async () => {
    setSigning(true);
    try {
      await codex.login();
      toast({ kind: "success", title: "Sesión de ChatGPT iniciada en Codex" });
    } catch (e) {
      toast({ kind: "error", title: "No se pudo iniciar sesión", detail: String(e) });
    } finally {
      setSigning(false);
      void load();
    }
  };

  return (
    <div className="flex flex-col gap-3 p-4">
      <div role="radiogroup" aria-label="Motor del asistente" className="grid grid-cols-2 gap-2">
        {ENGINES.map((e) => (
          <button
            key={e.id}
            role="radio"
            aria-checked={engine === e.id}
            onClick={() => set("engine", e.id)}
            className={cn(
              "flex flex-col gap-1.5 rounded-xl p-3 text-left transition",
              engine === e.id ? "bg-accent/10" : "bg-surface hover:bg-surface-2",
            )}
          >
            <span className="flex items-center gap-2 text-[12.5px] font-semibold text-fg"><e.icon size={14} className={engine === e.id ? "text-accent" : "text-muted"} />{e.title}</span>
            <span className="text-[11.5px] leading-relaxed text-muted">{e.hint}</span>
          </button>
        ))}
      </div>

      {engine === "codex" && (
        <div className="flex flex-col gap-3 rounded-xl bg-bg/40 p-3.5">
          <div className="flex items-center gap-2 text-[12.5px]">
            {loading && !status ? (
              <><Loader2 size={14} className="animate-spin text-muted" /> Comprobando Codex…</>
            ) : !status?.path ? (
              <><XCircle size={14} className="text-error" /> Codex no está instalado</>
            ) : status.login === "chatgpt" ? (
              <><CheckCircle2 size={14} className="text-success" /> Codex {status.version} · sesión de ChatGPT iniciada</>
            ) : status.login === "apikey" ? (
              <><CheckCircle2 size={14} className="text-warning" /> Codex {status.version} · usa una API key (no tu plan de ChatGPT)</>
            ) : (
              <><XCircle size={14} className="text-warning" /> Codex {status.version} · sin sesión iniciada</>
            )}
            <div className="flex-1" />
            <button onClick={() => void load()} title="Comprobar de nuevo" className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><RefreshCw size={13} className={loading ? "animate-spin" : undefined} /></button>
          </div>

          {status && !status.path && (
            <div className="flex flex-col gap-2 text-[12px] text-fg-2">
              <p>Instala la app de ChatGPT para escritorio (incluye Codex) o el CLI de Codex, inicia sesión con tu cuenta y pulsa comprobar.</p>
              <button onClick={() => void openUrl("https://chatgpt.com/download")} className="btn-primary flex h-8 w-fit items-center gap-1.5 rounded-md px-3 text-[12px]">Descargar ChatGPT <ExternalLink size={12} /></button>
            </div>
          )}
          {status?.path && status.login !== "chatgpt" && (
            <button onClick={() => void signIn()} disabled={signing} className="btn-primary flex h-8 w-fit items-center gap-1.5 rounded-md px-3 text-[12px] disabled:opacity-60">
              {signing ? <Loader2 size={13} className="animate-spin" /> : <LogIn size={13} />} {signing ? "Completa el inicio de sesión en el navegador…" : "Iniciar sesión con ChatGPT"}
            </button>
          )}
          {status?.path && (
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[12.5px] text-fg">Modelo</div>
                <div className="text-[11.5px] text-muted">Los que tu plan permite en Codex.</div>
              </div>
              <Select
                ariaLabel="Modelo de Codex"
                className="w-56"
                value={codexModel}
                onChange={(v) => set("codexModel", v)}
                options={[{ value: "", label: `Predeterminado${status.defaultModel ? ` (${status.defaultModel})` : ""}` }, ...status.models.map((m) => ({ value: m, label: m }))]}
              />
            </div>
          )}
          <p className="text-[11px] leading-relaxed text-faint">
            Lemon Studio solo lanza Codex; nunca lee tus credenciales. Codex puede editar archivos únicamente dentro del proyecto (y del estudio) y cada respuesta se puede deshacer. La generación de imágenes sigue necesitando la API key.
          </p>
        </div>
      )}
    </div>
  );
}
