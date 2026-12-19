import type { Agent } from "../agents/seed";
import { envBlock } from "../chat/env";
import { fs, type Roots } from "../../services/workspace";
import { buildContext, sectionDir, SECTIONS, type SectionFile, type SectionId, type SectionScope } from "./sections";

/** Agent prompt + environment + the team notes of the agent's sections (capped). */
export async function buildInstructions(agent: Agent, roots: Roots, slug: string | undefined, env: Parameters<typeof envBlock>[0] = {}): Promise<string> {
  const base = `${agent.prompt}\n\n${envBlock(env)}`;
  if (!roots.studio) return `${base}\n\nSin repositorio de estudio.`;
  const files: SectionFile[] = [];
  const r: Roots = { game: null, studio: roots.studio };
  const ids = SECTIONS.filter((s) => agent.sections.includes(s));
  for (const section of ids) {
    for (const scope of ["game", "global"] as SectionScope[]) {
      if (scope === "game" && !slug) continue;
      try {
        const list = (await fs.list(r, sectionDir(scope, section, slug ?? ""))).filter((e) => !e.dir && /\.(md|txt)$/i.test(e.name));
        for (const e of list) {
          const text = (await fs.read(r, e.path)).text;
          files.push({ scope, section: section as SectionId, path: e.path.replace(/^@studio\//, ""), text });
        }
      } catch { /* section folder may not exist yet */ }
    }
  }
  const ctx = buildContext(files);
  return ctx ? `${base}\n\n${ctx}` : base;
}
