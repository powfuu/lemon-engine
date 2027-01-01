import { watchNativeFullscreen } from "./lib/useOverlay";
import { useDrive } from "./features/drive/drive";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { useSettings } from "./stores/settingsStore";
import { useUi } from "./stores/uiStore";
import { useLibrary } from "./features/library/libraryStore";
import { useChats } from "./features/chat/chatStore";
import { useGodot } from "./features/godot/godotStore";
import { useDiscord, watchChannels } from "./features/discord/discord";
import { useRuleLibrary } from "./features/agentConfig/library";
import { initTheme } from "./features/theme/applyTheme";
import { isTauri } from "./lib/platform";
import { flushPendingWrites } from "./services/persistence";
import "./styles/index.css";

import { invoke } from "@tauri-apps/api/core";

const showStartupStatus = (message: string) => {
  if (isTauri) void invoke("startup_status", { message }).catch(console.error);
};
const minimumStartup = new Promise<void>((resolve) => window.setTimeout(resolve, isTauri ? 4400 : 0));

showStartupStatus("Cargando tus preferencias…");
// Load persisted state before the first render so the UI never flashes defaults.
await Promise.allSettled([useUi, useLibrary, useSettings, useChats, useGodot, useDiscord, useRuleLibrary, useDrive].map((s) => s.persist.rehydrate()));
watchNativeFullscreen();
initTheme();
// Discord: reconnect silently with the token saved in the keyring (never read by the UI).
void import("./services/secrets").then(({ secretPresent }) =>
  secretPresent("discord").then((has) => (has ? useDiscord.getState().reconnect().then(watchChannels) : useDiscord.setState({ connected: false }))),
).catch((e) => useDiscord.setState({ error: String(e) }));
// Install Godot + export templates, then the EOD-MFU animation engine (native deps), in the background
// on first launch. ensureEodEngine never throws: if Node is missing the engine feature just stays off.
void import("./features/installer/installer").then((m) => {
  void m.ensureGodot().catch(() => undefined);
  void m.ensureEodEngine().catch(() => undefined);
});

const libraryState = useLibrary.getState();
showStartupStatus(libraryState.roots.length ? "Buscando tus proyectos…" : "Preparando el espacio de trabajo…");
const preparation = Promise.allSettled([
  isTauri ? libraryState.scan() : undefined,
  document.fonts?.load('600 16px "Inter Variable"'),
]);
// Let a slow disk or network folder finish in the background after the splash.
const waitForPreparation = new Promise<void>((resolve) => {
  const timeout = window.setTimeout(resolve, 5500);
  void preparation.then(() => {
    window.clearTimeout(timeout);
    showStartupStatus("Preparando el espacio de trabajo…");
    resolve();
  });
});
await Promise.all([minimumStartup, waitForPreparation]);

window.addEventListener("beforeunload", () => void flushPendingWrites());
// macOS WebKit adds its own autocorrect / inline-prediction bubbles ("Jorge ×") to text fields.
// They don't belong in an editor: switch them off on every input and textarea as it gets focus.
document.addEventListener(
  "focusin",
  (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || el.dataset.noSuggest) return;
    el.dataset.noSuggest = "1";
    el.setAttribute("autocorrect", "off");
    el.setAttribute("autocapitalize", "off");
    el.setAttribute("writingsuggestions", "false");
    el.spellcheck = false;
    if (!el.getAttribute("autocomplete")) el.setAttribute("autocomplete", "off");
  },
  true,
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary label="Lemon Studio">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// No WebView "Reload / Inspect" menu on right-click. Text fields and selectable text keep it
// (cut / copy / paste); our own menus call preventDefault themselves.
window.addEventListener("contextmenu", (e) => {
  const t = e.target as HTMLElement | null;
  if (t?.closest("input, textarea, [contenteditable=true], .selectable") && !e.defaultPrevented) return;
  e.preventDefault();
});
