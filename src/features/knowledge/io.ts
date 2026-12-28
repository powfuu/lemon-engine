/** Reading and writing the knowledge base (`.lemon/knowledge/`) through the project file service. */
import { fs } from "../../services/workspace";
import { INDEX_PATH, itemDir, learnedPath, parseItem, refsPath, type KnowledgeEntry, type KnowledgeItem } from "./knowledge";

const roots = (root: string) => ({ game: root, studio: null });

export async function loadIndex(root: string): Promise<KnowledgeItem[]> {
  try {
    const { text } = await fs.read(roots(root), INDEX_PATH);
    const v = JSON.parse(text) as { items?: unknown[] };
    return (v.items ?? []).map(parseItem).filter((x): x is KnowledgeItem => !!x);
  } catch {
    return [];
  }
}

export async function saveIndex(root: string, items: KnowledgeItem[]) {
  await fs.write(roots(root), INDEX_PATH, `${JSON.stringify({ version: 1, items }, null, 2)}\n`);
}

export async function readLearned(root: string, id: string): Promise<string> {
  return fs.read(roots(root), learnedPath(id)).then((r) => r.text, () => "");
}

/** Every item with its lessons (for the UI and for the agents). */
export async function loadKnowledge(root: string): Promise<KnowledgeEntry[]> {
  const items = await loadIndex(root);
  return Promise.all(items.map(async (i) => ({ ...i, learned: await readLearned(root, i.id) })));
}

/** The agent's pick of style frames (`refs.json`), keeping only files the reference has. */
export async function readRefs(root: string, item: KnowledgeItem): Promise<string[]> {
  try {
    const { text } = await fs.read(roots(root), refsPath(item.id));
    const v = JSON.parse(text) as unknown;
    if (!Array.isArray(v)) return [];
    const names = v.filter((x): x is string => typeof x === "string").map((x) => x.replace(/\\/g, "/").split("/").pop()!);
    return [...new Set(names)].filter((n) => item.files.includes(n)).slice(0, 8);
  } catch {
    return [];
  }
}

export async function writeRefs(root: string, id: string, refs: string[]) {
  await fs.write(roots(root), refsPath(id), `${JSON.stringify(refs)}\n`);
}

/** Project paths of the active references' style frames, interleaved so each reference is represented. */
export function activeRefPaths(items: KnowledgeItem[], max = 6): string[] {
  const lists = items.filter((i) => i.enabled && i.refs?.length).map((i) => i.refs!.map((f) => `${itemDir(i.id)}/${f}`));
  const out: string[] = [];
  for (let k = 0; out.length < max && lists.some((l) => l[k]); k++) for (const l of lists) if (l[k] && out.length < max) out.push(l[k]!);
  return out;
}
