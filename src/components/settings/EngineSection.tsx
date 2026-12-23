import { useEffect, useState, type ReactNode } from "react";
import { Bot, CheckCircle2, CircleDashed, ExternalLink, Loader2, LogIn, MessageSquare, RefreshCw, Sparkles, XCircle } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useSettings } from "../../stores/settingsStore";
import { useEngines } from "../../features/chat/engines";
import { ACCESS_LABEL, ENGINES, ENGINE_ORDER, type Access } from "../../features/chat/engine";
import type { Engine } from "../../features/chat/effort";
import { codex } from "../../services/codex";
import { claude } from "../../services/claude";
import { toast } from "../../stores/toastStore";
import { cn } from "../../lib/cn";
import { Select } from "../ui/Select";
import { SecretInput } from "./SecretsSection";

/** Brand icon per engine: chat bubble for ChatGPT, bot for Claude, sparkles for the OpenAI API. */
export const ENGINE_ICON: Record<Engine, typeof Bot> = { codex: MessageSquare, claude: Bot, api: Sparkles, claudeApi: Bot };

const ACCESS_HINT: Record<Access, string> = {
  account: "Sin pago aparte: usa los límites de tu plan.",
  token: "Pago por uso con tu clave. Se guarda en el llavero del sistema, nunca en archivos.",
};

const ABOUT: Record<Engine, string> = {
  codex: "Tu plan de ChatGPT, a través de Codex (la herramienta oficial de OpenAI).",
  claude: "Tu plan de Claude (Pro o Max), a través de Claude Code.",
  api: "Pago por uso en platform.openai.com. Incluye la generación de sprites.",
  claudeApi: "Pago por uso en console.anthropic.com. Funciona a través de Claude Code.",
};

/**
 * Every assistant the studio can use, grouped by how it is reached: your account (plan limits)
 * or an API key (pay per use). Several can be connected at once; each chat picks one.
 */
export function EngineSection() {
  const { byEngine, loaded, refresh } = useEngines();
  const engine = useSettings((s) => s.engine);
  const set = useSettings((s) => s.set);
  useEffect(() => { void refresh(); }, [refresh]);
  const connected = ENGINE_ORDER.filter((e) => byEngine[e]?.ready);

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-[14rem] flex-1 text-[12px] leading-relaxed text-muted">
          Conecta los asistentes que quieras: puedes tener varios a la vez y elegir uno en cada chat, junto al campo de mensaje.
        </p>
        <div className="flex items-center gap-2">
          <span className="whitespace-nowrap text-[12px] text-fg-2">Para chats nuevos</span>
          <Select
            ariaLabel="Asistente predeterminado"
            className="w-56"
            disabled={!connected.length}
            value={connected.includes(engine) ? engine : connected[0] ?? engine}
            options={(connected.length ? connected : [engine]).map((e) => {
              const Icon = ENGINE_ICON[e];
              return { value: e, label: connected.length ? ENGINES[e].name : "Ninguno conectado", icon: <Icon size={13} /> };
            })}
            onChange={(v) => set("engine", v as Engine)}
          />
        </div>
      </div>

      {(["account", "token"] as const).map((access) => (
        <div key={access} className="flex flex-col gap-2">
          <div className="flex items-baseline gap-2 px-0.5">
            <span className="text-[12.5px] font-semibold text-fg">{ACCESS_LABEL[access]}</span>
            <span className="text-[11.5px] text-faint">{ACCESS_HINT[access]}</span>
          </div>
          <div className="flex flex-col overflow-hidden rounded-xl bg-bg/40">
            {ENGINE_ORDER.filter((e) => ENGINES[e].access === access).map((e) => (
              <Connection key={e} engine={e} isDefault={engine === e && !!byEngine[e]?.ready} loading={!loaded} />
            ))}
          </div>
        </div>
      ))}

      <p className="text-[11px] leading-relaxed text-faint">
        Lemon Studio solo lanza Codex y Claude Code; nunca lee tus credenciales. Pueden editar archivos y ejecutar comandos dentro del proyecto, y cada respuesta se puede deshacer.
      </p>
    </div>
  );
}

function Connection({ engine, isDefault, loading }: { engine: Engine; isDefault: boolean; loading: boolean }) {
  const state = useEngines((s) => s.byEngine[engine]);
  const refresh = useEngines((s) => s.refresh);
  const Icon = ENGINE_ICON[engine];
  const info = ENGINES[engine];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line-soft px-3.5 py-3 last:border-b-0">
      <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", state?.ready ? "bg-accent/10 text-accent" : "bg-surface text-muted")}>
        <Icon size={15} />
      </span>
      <div className="min-w-[12rem] flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-medium text-fg">{info.name}</span>
          {isDefault && <span className="rounded-full bg-surface-2 px-1.5 py-px text-[10px] text-muted">Predeterminado</span>}
        </div>
        <div className="mt-0.5 text-[11.5px] text-muted">{ABOUT[engine]}</div>
        <Status ready={state?.ready} detail={state?.detail} loading={loading && !state} />
      </div>
      <Action engine={engine} ready={!!state?.ready} detail={state?.detail ?? ""} onDone={() => void refresh()} />
    </div>
  );
}

function Status({ ready, detail, loading }: { ready?: boolean; detail?: string; loading: boolean }) {
  let body: ReactNode;
  if (loading) body = <><Loader2 size={12} className="animate-spin" /> Comprobando…</>;
  else if (ready) body = <><CheckCircle2 size={12} className="text-success" /> Conectado · {detail}</>;
  else if (detail) body = <><XCircle size={12} className="text-warning" /> {detail}</>;
  else body = <><CircleDashed size={12} /> Sin conectar</>;
  return <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-fg-2">{body}</div>;
}

const btn = "flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-[12px]";

/** What to do next for this connection: install, sign in, or paste the key. */
function Action({ engine, ready, detail, onDone }: { engine: Engine; ready: boolean; detail: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  if (engine === "api") return <SecretInput name="openai" label="API key de OpenAI" onChange={onDone} />;
  if (engine === "claudeApi") {
    if (/no está instalado/.test(detail)) return <InstallClaude />;
    return <SecretInput name="anthropic" label="API key de Anthropic" onChange={onDone} />;
  }
  if (/no está instalado/.test(detail)) return engine === "codex" ? (
    <button onClick={() => void openUrl("https://chatgpt.com/download")} className={cn(btn, "btn-primary")}>Descargar ChatGPT <ExternalLink size={12} /></button>
  ) : <InstallClaude />;

  const signIn = async () => {
    setBusy(true);
    try {
      await (engine === "codex" ? codex.login() : claude.login());
      toast({ kind: "success", title: engine === "codex" ? "Sesión de ChatGPT iniciada" : "Sesión de Claude iniciada" });
    } catch (e) {
      toast({ kind: "error", title: "No se pudo iniciar sesión", detail: String(e) });
    } finally {
      setBusy(false);
      onDone();
    }
  };
  if (ready) {
    return (
      <button onClick={onDone} title="Comprobar de nuevo" className={cn(btn, "bg-surface-2/60 text-muted hover:text-fg")}>
        <RefreshCw size={13} /> Comprobar
      </button>
    );
  }
  return (
    <button onClick={() => void signIn()} disabled={busy} className={cn(btn, "btn-primary disabled:opacity-60")}>
      {busy ? <Loader2 size={13} className="animate-spin" /> : <LogIn size={13} />}
      {busy ? "Completa el inicio de sesión en el navegador…" : engine === "codex" ? "Iniciar sesión con ChatGPT" : "Iniciar sesión con Claude"}
    </button>
  );
}

function InstallClaude() {
  return (
    <button onClick={() => void openUrl("https://docs.claude.com/en/docs/claude-code/overview")} className={cn(btn, "btn-primary")}>
      Instalar Claude Code <ExternalLink size={12} />
    </button>
  );
}

