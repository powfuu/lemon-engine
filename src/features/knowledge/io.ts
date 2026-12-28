/** Reading and writing the knowledge base (`.lemon/knowledge/`) through the project file service. */
import { fs } from "../../services/workspace";
import { INDEX_PATH, learnedPath, parseItem, type KnowledgeEntry, type KnowledgeItem } from "./knowledge";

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
