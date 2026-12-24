import { AnimatePresence, MotionConfig } from "framer-motion";
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../lib/platform";
import { useLibrary } from "../features/library/libraryStore";
import { useUi } from "../stores/uiStore";
import { LibraryView } from "../components/library/LibraryView";
import { EditorView } from "../components/editor/EditorView";
import { SettingsView } from "../components/settings/SettingsView";
import { Modal } from "../components/ui/Modal";
import { Toaster } from "../components/ui/Toaster";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { TitleTooltips } from "../components/ui/TitleTooltips";
import { ErrorBoundary } from "../components/ui/ErrorBoundary";
import { CredentialsDialog } from "../components/git/CredentialsDialog";
import { CommandPalette } from "../components/palette/CommandPalette";
import { RemoteHost } from "../features/remote/RemoteHost";
import { AgentConfigDialog } from "../components/agent/AgentConfigDialog";
import { DownloadsPanel } from "../components/ui/DownloadsPanel";
import { WindowControls } from "../components/layout/WindowControls";
import { UpdateOverlay } from "../components/ui/UpdateOverlay";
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
      <ErrorBoundary quiet label="Tooltips"><TitleTooltips /></ErrorBoundary>
      <ErrorBoundary quiet label="Credenciales"><CredentialsDialog /></ErrorBoundary>
      <ErrorBoundary quiet label="Actualización"><UpdateOverlay /></ErrorBoundary>
    </MotionConfig>
  );
}
