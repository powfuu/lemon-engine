import { fs } from "../../services/workspace";
import { CONFIG_PATH, DEFAULT_CONFIG, parseConfig, type AgentConfig } from "./config";

const roots = (root: string) => ({ game: root, studio: null });

/** The project's agent config (defaults when the project has none yet). */
export const loadAgentConfig = (root: string): Promise<AgentConfig> =>
  fs.read(roots(root), CONFIG_PATH).then((r) => parseConfig(r.text), () => DEFAULT_CONFIG);

/** Saved inside the project so the whole team shares it (commit it with the game). */
export const saveAgentConfig = (root: string, c: AgentConfig) => fs.write(roots(root), CONFIG_PATH, `${JSON.stringify(c, null, 2)}\n`);
