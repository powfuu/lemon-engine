import { AnimatePresence, MotionConfig } from "framer-motion";
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "../lib/platform";
import { useGodot } from "../features/godot/godotStore";
import { useLibrary } from "../features/library/libraryStore";
import { useUi } from "../stores/uiStore";
import { LibraryView } from "../components/library/LibraryView";
import { EditorView } from "../components/editor/EditorView";
import { SettingsView } from "../components/settings/SettingsView";
import { Modal } from "../components/ui/Modal";
import { Toaster } from "../components/ui/Toaster";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { PromptDialog } from "../components/ui/PromptDialog";
import { TitleTooltips } from "../components/ui/TitleTooltips";
import { ErrorBoundary } from "../components/ui/ErrorBoundary";
import { CredentialsDialog } from "../components/git/CredentialsDialog";
import { CommandPalette } from "../components/palette/CommandPalette";
import { RemoteHost } from "../features/remote/RemoteHost";
import { AgentConfigDialog } from "../components/agent/AgentConfigDialog";
import { DownloadsPanel } from "../components/ui/DownloadsPanel";
import { WindowControls } from "../components/layout/WindowControls";
import { checkForUpdates } from "../services/updater";

/** Library (start screen) → Editor for the opened project. Settings is a modal over both. */
export function App() {
  const current = useLibrary((s) => s.current);
  const { settingsOpen, setSettingsOpen } = useUi();
  useEffect(() => {
    if (isTauri) void invoke("startup_ready").catch(console.error);
    void checkForUpdates();
    const updates = window.setInterval(() => void checkForUpdates(), 30 * 60 * 1000);
    return () => window.clearInterval(updates);
  }, []);
  // Freeze guard: beat a heartbeat from requestAnimationFrame (so it stops the moment the view stops
  // repainting — a freeze), and recover if the native watchdog had to kill a game that froze the view.
  useEffect(() => {
    if (!isTauri) return;
    let raf = 0;
    let last = 0;
    const beat = (t: number) => {
      if (t - last > 400) { last = t; void invoke("studio_heartbeat").catch(() => undefined); }
      raf = requestAnimationFrame(beat);
    };
    raf = requestAnimationFrame(beat);
    let stop = () => {};
    void listen("game-froze-recovered", () => useGodot.getState().recoverFromFreeze()).then((un) => { stop = un; });
    return () => { cancelAnimationFrame(raf); stop(); };
  }, []);
  // Animations always on, even with the OS "reduce motion" setting (product decision).
  return (
    <MotionConfig reducedMotion="never">
      <ErrorBoundary label={current ? "Editor" : "Biblioteca"}>
        {current ? <EditorView key={current} path={current} /> : <LibraryView onSettings={() => setSettingsOpen(true)} />}
      </ErrorBoundary>
      <AnimatePresence>
        {settingsOpen && (
          <Modal key="settings" title="Ajustes" width={920} onClose={() => setSettingsOpen(false)}>
            <ErrorBoundary label="Ajustes"><SettingsView /></ErrorBoundary>
          </Modal>
        )}
      </AnimatePresence>
      <ErrorBoundary quiet label="Controles de ventana"><WindowControls /></ErrorBoundary>
      <ErrorBoundary quiet label="Descargas"><DownloadsPanel /></ErrorBoundary>
      <ErrorBoundary quiet label="Paleta de comandos"><CommandPalette /></ErrorBoundary>
      <ErrorBoundary label="Control móvil"><RemoteHost /></ErrorBoundary>
      <ErrorBoundary quiet label="Agente del proyecto"><AgentConfigDialog /></ErrorBoundary>
      <ErrorBoundary quiet label="Avisos"><Toaster /></ErrorBoundary>
      <ErrorBoundary quiet label="Confirmación"><ConfirmDialog /></ErrorBoundary>
      <ErrorBoundary quiet label="Entrada de texto"><PromptDialog /></ErrorBoundary>
      <ErrorBoundary quiet label="Tooltips"><TitleTooltips /></ErrorBoundary>
      <ErrorBoundary quiet label="Credenciales"><CredentialsDialog /></ErrorBoundary>
    </MotionConfig>
  );
}
