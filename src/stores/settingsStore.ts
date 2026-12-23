import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "./persist";
import { DEFAULT_MODELS, type Role } from "../features/agents/roles";

export interface Settings {
  /** Theme id (see features/theme/themes.ts) or "system". */
  theme: string;
  /** Themes used by "system" when the OS is in dark / light mode. */
  systemDark: string;
  systemLight: string;
  notifications: boolean;
  /** Godot executable; empty = auto-detect. */
  godotPath: string;
  /** OpenAI model per task type. */
  models: Record<Role, string>;
  /** Local clone of the shared studio repo; empty = none. */
  studioPath: string;
  /** Timeout for commands run by the assistant. */
  commandTimeoutSec: number;
  /** Assistant engine: OpenAI API key (default), ChatGPT plan via Codex, or Anthropic via Claude Code. */
  engine: "api" | "codex" | "claude";
  /** Codex model; empty = Codex's own default. */
  codexModel: string;
  /** Claude model (e.g. opus / sonnet / haiku); empty = Claude Code's own default. */
  claudeModel: string;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "engine",
  systemDark: "engine",
  systemLight: "paper",
  notifications: true,
  godotPath: "",
  models: DEFAULT_MODELS,
  studioPath: "",
  commandTimeoutSec: 120,
  engine: "api",
  codexModel: "",
  claudeModel: "",
};

interface SettingsState extends Settings {
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  reset: () => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      set: (key, value) => set({ [key]: value } as Partial<Settings>),
      reset: () => set(DEFAULT_SETTINGS),
    }),
    { ...persistOptions, name: "lemon.settings", version: 2, migrate: (old) => ({ ...DEFAULT_SETTINGS, ...(old as Partial<Settings>), theme: "engine" }) },
  ),
);
