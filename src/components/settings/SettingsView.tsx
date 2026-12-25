import { AnimatePresence, motion } from "framer-motion";
import { spring, swap } from "../../lib/motion";
import { useState } from "react";
import type { ReactNode } from "react";
import { Bot, FolderGit2, Gamepad2, KeyRound, Palette, RefreshCw, Sparkles } from "lucide-react";
import { useSettings } from "../../stores/settingsStore";
import { cn } from "../../lib/cn";
import { ThemePicker } from "./ThemePicker";
import { Row } from "./rows";
import { SecretsSection } from "./SecretsSection";
import { EngineSection } from "./EngineSection";
import { ModelsSection } from "./ModelsSection";
import { StudioSection } from "./StudioSection";
import { godot } from "../../services/workspace";
import { useAppUpdate, checkForUpdates } from "../../services/updater";
import { useUi } from "../../stores/uiStore";
import { toast } from "../../stores/toastStore";
import { open as openDialog } from "@tauri-apps/plugin-dialog";

const field = "h-8 rounded-md bg-bg px-2.5 text-[12.5px] text-fg placeholder:text-faint focus:outline-none focus:ring-1 focus:ring-accent/60";
const button = "h-8 rounded-md px-3 text-[12.5px] bg-surface-2/60 text-fg hover:bg-surface-2";

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mb-6">
    <div className="term-heading mb-2">{title}</div>
    <div className="divide-y divide-line-soft rounded-lg border border-line bg-surface">{children}</div>
  </section>
);

function AppUpdate() {
  const current = useAppUpdate((s) => s.current);
  const latest = useAppUpdate((s) => s.latest);
  const installing = useAppUpdate((s) => s.installing);
  const [checking, setChecking] = useState(false);
  const [upToDate, setUpToDate] = useState(false);
  const check = async () => {
    setChecking(true);
    setUpToDate(false);
    await checkForUpdates();
    setChecking(false);
    if (!useAppUpdate.getState().latest) { setUpToDate(true); window.setTimeout(() => setUpToDate(false), 3000); }
  };
  return (
    <div className="mb-1 rounded-lg px-2.5 py-2">
      <div className="text-[11px] text-faint">Lemon Studio {current || "…"}</div>
      {latest ? (
        <button type="button" disabled={installing} onClick={() => { useUi.getState().setSettingsOpen(false); void useAppUpdate.getState().install(); }} className="btn-primary mt-1.5 flex min-h-8 w-full items-center justify-center rounded-md px-2 py-1.5 text-center text-[12px] font-medium leading-tight">
          {installing ? "Instalando…" : `Actualizar a ${latest}`}
        </button>
      ) : (
        <button type="button" disabled={checking} onClick={() => void check()} className="mt-1.5 flex min-h-8 w-full items-center justify-center gap-1.5 rounded-md bg-surface-2 px-2 py-1.5 text-center text-[12px] font-medium leading-tight text-muted hover:text-fg disabled:opacity-60">
          <RefreshCw size={12} className={checking ? "animate-spin" : undefined} />
          {checking ? "Buscando…" : upToDate ? "Ya tienes la última versión" : "Buscar actualizaciones"}
        </button>
      )}
    </div>
  );
}

function Toggle({ k }: { k: "notifications" | "autoLaunchGame" }) {
  const value = useSettings((s) => s[k]);
  const set = useSettings((s) => s.set);
  return (
    <button role="switch" aria-checked={value} onClick={() => set(k, !value)} className={cn("relative h-5 w-9 rounded-full transition-colors", value ? "bg-accent" : "bg-surface-2")}>
      <span className={cn("absolute top-0.5 h-4 w-4 rounded-full transition-all", value ? "left-[18px] bg-black" : "left-0.5 bg-muted")} />
    </button>
  );
}

export function SettingsView() {
  const s = useSettings();
  const [tab, setTab] = useState("Cuentas");
  const sections: { id: string; icon: React.ReactNode; hint: string; body: React.ReactNode }[] = [
    { id: "Cuentas", icon: <KeyRound size={15} />, hint: "Asistentes, claves e integraciones", body: (
      <>
        <Section title="Motor del asistente">
          <EngineSection />
        </Section>
        <Section title="Integraciones">
          <SecretsSection />
        </Section>
      </>
    ) },
    { id: "Modelos", icon: <Sparkles size={15} />, hint: "Modelo por tarea", body: (
      <Section title="Modelos">
        <ModelsSection />
      </Section>
    ) },
    { id: "Godot", icon: <Gamepad2 size={15} />, hint: "Motor y ejecutable", body: (
      <Section title="Godot">
        <Row label="Ejecutable de Godot" hint="Vacío = detectar automáticamente (4.3 o superior).">
          <div className="flex items-center gap-2">
            <input value={s.godotPath} onChange={(e) => s.set("godotPath", e.target.value)} aria-label="Ruta de Godot" placeholder="Automático" className={cn(field, "w-64")} />
            <button
              className={button}
              onClick={async () => {
                const p = await openDialog({ title: "Selecciona Godot (Godot.app o ejecutable)", defaultPath: "/Applications" });
                if (typeof p !== "string") return;
                godot.detect(p).then(
                  (g) => { s.set("godotPath", g.path); toast({ kind: "success", title: `Godot ${g.version}`, detail: g.path }); },
                  (e) => toast({ kind: "error", title: "Eso no parece Godot", detail: String(e) }),
                );
              }}
            >
              Elegir…
            </button>
            <button
              className={button}
              onClick={() =>
                godot.detect(s.godotPath).then(
                  (g) => { s.set("godotPath", g.path); toast({ kind: "success", title: `Godot ${g.version}`, detail: g.path }); },
                  (e) => toast({ kind: "error", title: "No se encontró Godot", detail: String(e) }),
                )
              }
            >
              Detectar
            </button>
          </div>
        </Row>
        <Row label="Abrir el último juego al iniciar" hint="Lanza automáticamente el último juego abierto al arrancar Lemon Studio. Desactivado por defecto; con esto apagado solo arranca al pulsar Jugar.">
          <Toggle k="autoLaunchGame" />
        </Row>
      </Section>
    ) },
    { id: "Asistente", icon: <Bot size={15} />, hint: "Límites y avisos", body: (
      <Section title="Asistente">
        <Row label="Tiempo máximo por comando" hint="Segundos (5–600) antes de cortar un comando que lance el asistente.">
          <input
            type="number"
            min={5}
            max={600}
            aria-label="Tiempo máximo por comando"
            value={s.commandTimeoutSec}
            onChange={(e) => s.set("commandTimeoutSec", Math.min(600, Math.max(5, Math.round(Number(e.target.value)) || 120)))}
            className={cn(field, "w-24")}
          />
        </Row>
        <Row label="Notificaciones" hint="Avisar cuando el asistente termina una tarea con la app en segundo plano.">
          <Toggle k="notifications" />
        </Row>
        <div className="px-4 py-3 text-[11.5px] text-warning">El asistente modifica archivos y ejecuta comandos sin pedir confirmación. Usa Detener y Deshacer.</div>
      </Section>
    ) },
    { id: "Estudio", icon: <FolderGit2 size={15} />, hint: "Repositorio del equipo", body: (
      <Section title="Estudio">
        <StudioSection />
      </Section>
    ) },
    { id: "Apariencia", icon: <Palette size={15} />, hint: "Tema y colores", body: (
      <Section title="Apariencia">
        <ThemePicker />
      </Section>
    ) },
  ];
  const cur = sections.find((x) => x.id === tab) ?? sections[0]!;
  return (
    <div className="flex h-[min(620px,78vh)]">
      <nav aria-label="Secciones de ajustes" className="flex w-56 shrink-0 flex-col gap-0.5 border-r border-line-soft bg-bg/40 p-2">
        {sections.map((x) => (
          <button
            key={x.id}
            onClick={() => setTab(x.id)}
            aria-current={x.id === tab ? "page" : undefined}
            className={cn("relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors", x.id === tab ? "text-fg" : "text-fg-2 hover:bg-surface")}
          >
            {/* The highlight slides from the old section to the new one. */}
            {x.id === tab && <motion.span layoutId="settings-tab" transition={spring.snappy} className="absolute inset-0 -z-0 rounded-lg bg-surface-2" />}
            <span className={cn("relative transition-colors", x.id === tab ? "text-accent" : "text-muted")}>{x.icon}</span>
            <span className="relative flex min-w-0 flex-col leading-tight">
              <span className="truncate text-[12.5px] font-medium">{x.id.replace(" de OpenAI", "")}</span>
              <span className="truncate text-[11px] text-faint">{x.hint}</span>
            </span>
          </button>
        ))}
        <div className="flex-1" />
        <AppUpdate />
      </nav>
      <div className="relative min-w-0 flex-1 overflow-y-auto">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={cur.id} {...swap} className="px-6 py-5">{cur.body}</motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
