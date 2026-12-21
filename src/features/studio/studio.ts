import { gameSlug } from "./slug";
import { create } from "zustand";
import { fs, type Roots } from "../../services/workspace";
import { toast } from "../../stores/toastStore";
import { useSettings } from "../../stores/settingsStore";

export { gameSlug };

export interface StudioConfig {
  version: 1;
  discord: { guildId: string; channels: Record<string, string> };
}

const SECTION_IDS = ["sprites", "personajes", "musica", "historia", "avances", "bugs", "general"];
const CONFIG = "lemon-studio.json";
const defaults = (): StudioConfig => ({ version: 1, discord: { guildId: "", channels: {} } });

const README = `# Estudio Lemon Studio

Repositorio compartido del equipo (no es parte de ningún juego).

\`\`\`
lemon-studio.json                 configuración (Discord: servidor y canales)
agents.json                       agentes del estudio
sections/<sección>/               secciones globales
games/<juego>/sections/<sección>/ secciones por juego
games/<juego>/tasks.json          tareas del juego
\`\`\`

Secciones: ${SECTION_IDS.join(", ")}.
`;

const roots = (root: string): Roots => ({ game: root, studio: null });
const studioRoots = (): Roots | null => {
  const p = useSettings.getState().studioPath;
  return p ? roots(p) : null;
};

export async function isStudio(root: string): Promise<boolean> {
  return fs.read(roots(root), CONFIG).then(() => true, () => false);
}

async function writeNew(root: string, path: string, text: string) {
  try {
    await fs.write(roots(root), path, text, "");
  } catch (e) {
    if (!/exist/i.test(String(e))) throw e;
  }
}

/** Creates the studio layout (idempotent; never overwrites existing files). */
export async function scaffold(root: string): Promise<void> {
  await writeNew(root, CONFIG, JSON.stringify(defaults(), null, 2) + "\n");
  await writeNew(root, "README.md", README);
  for (const id of SECTION_IDS) await writeNew(root, `sections/${id}/.gitkeep`, "");
}

export async function readConfig(): Promise<StudioConfig> {
  const r = studioRoots();
  if (!r) return defaults();
  try {
    const cfg = JSON.parse((await fs.read(r, CONFIG)).text) as StudioConfig;
    return { ...defaults(), ...cfg, discord: { ...defaults().discord, ...cfg.discord } };
  } catch (e) {
    toast({ kind: "error", title: "lemon-studio.json no es válido", detail: String(e) });
    return defaults();
  }
}

export async function writeConfig(cfg: StudioConfig): Promise<void> {
  const r = studioRoots();
  if (!r) throw new Error("Configura el estudio en Ajustes");
  let version: string | undefined;
  try {
    version = (await fs.read(r, CONFIG)).version;
  } catch {
    version = "";
  }
  await fs.write(r, CONFIG, JSON.stringify(cfg, null, 2) + "\n", version);
}

interface Game { root: string; slug: string }
const gameCache = new Map<string, string>();

/** Game of the given project folder (slug cached per root). */
export async function currentGame(root: string): Promise<Game> {
  let slug = gameCache.get(root);
  if (!slug) {
    const text = await fs.read(roots(root), "project.godot").then((r) => r.text, () => "");
    slug = gameSlug(text, root.split(/[\\/]/).filter(Boolean).pop() ?? "");
    gameCache.set(root, slug);
  }
  return { root, slug };
}

/** Creates games/<slug>/sections/* in the studio on first use. */
export async function ensureGameDir(slug: string): Promise<void> {
  const p = useSettings.getState().studioPath;
  if (!p) return;
  for (const id of SECTION_IDS) await writeNew(p, `games/${slug}/sections/${id}/.gitkeep`, "");
}

/** Placeholder store so UI can react to studio status changes (path comes from settings). */
export const useStudio = create<{ tick: number; bump: () => void }>()((set) => ({ tick: 0, bump: () => set((s) => ({ tick: s.tick + 1 })) }));
