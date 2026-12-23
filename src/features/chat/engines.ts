import { create } from "zustand";
import type { Engine } from "./effort";
import { pickEngine } from "./engine";
import { useCodexStatus } from "./codexStatus";
import { claude } from "../../services/claude";
import { secretPresent } from "../../services/secrets";
import { useUi } from "../../stores/uiStore";
import { isTauri } from "../../lib/platform";

/** Whether an engine can answer right now, and how it is connected (shown next to it). */
export interface EngineReady { ready: boolean; detail: string }

interface EnginesState {
  byEngine: Partial<Record<Engine, EngineReady>>;
  loaded: boolean;
  refresh: () => Promise<void>;
}

let inflight: Promise<void> | null = null;

/** Connection state of every engine, so the chat only offers the ones that are signed in. */
export const useEngines = create<EnginesState>()((set) => ({
  byEngine: {},
  loaded: false,
  refresh: () => {
    if (!isTauri) return Promise.resolve();
    inflight ??= (async () => {
      const [openaiKey, , claudeStatus, anthropicKey] = await Promise.allSettled([
        secretPresent("openai"),
        useCodexStatus.getState().load(),
        claude.status(),
        secretPresent("anthropic"),
      ]);
      const ok = <T,>(r: PromiseSettledResult<T>) => (r.status === "fulfilled" ? r.value : undefined);
      const cx = useCodexStatus.getState().status;
      const cl = ok(claudeStatus);
      const api: EngineReady = ok(openaiKey) ? { ready: true, detail: "API key" } : { ready: false, detail: "Falta la API key de OpenAI" };
      const codex: EngineReady = !cx?.path
        ? { ready: false, detail: "Codex no está instalado" }
        : cx.login === "none"
          ? { ready: false, detail: "Sin sesión de ChatGPT" }
          : { ready: true, detail: cx.login === "chatgpt" ? "Tu cuenta de ChatGPT" : "Codex con API key" };
      const claudeAccount: EngineReady = !cl?.path
        ? { ready: false, detail: "Claude Code no está instalado" }
        : cl.loggedIn ? { ready: true, detail: cl.email ? `Tu cuenta · ${cl.email}` : "Tu cuenta de Claude" } : { ready: false, detail: "Sin sesión de Claude" };
      // The key is used through Claude Code too, so it must be installed.
      const claudeApi: EngineReady = !cl?.path
        ? { ready: false, detail: "Claude Code no está instalado" }
        : ok(anthropicKey) ? { ready: true, detail: "API key" } : { ready: false, detail: "Falta la API key de Anthropic" };
      set({ byEngine: { api, codex, claude: claudeAccount, claudeApi }, loaded: true });
    })().finally(() => { inflight = null; });
    return inflight;
  },
}));

/** Engine a chat really uses: its own, else the default, else the first one connected. */
export function usableEngine(own: Engine | undefined, fallback: Engine): Engine {
  const { byEngine, loaded } = useEngines.getState();
  if (!loaded) return own ?? fallback;
  return pickEngine(own, fallback, Object.fromEntries(Object.entries(byEngine).map(([k, v]) => [k, !!v?.ready])));
}

// Keep it current: after closing Ajustes (keys, sign-ins) and when coming back to the window (a sign-in finished in the browser or a terminal).
if (isTauri) {
  let wasOpen = useUi.getState().settingsOpen;
  useUi.subscribe((s) => {
    if (wasOpen && !s.settingsOpen) void useEngines.getState().refresh();
    wasOpen = s.settingsOpen;
  });
  window.addEventListener("focus", () => void useEngines.getState().refresh());
}
