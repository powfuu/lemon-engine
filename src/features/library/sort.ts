import type { LibraryItem } from "../../services/library";

export type LibrarySort = "recent" | "name";

/** "recent" = last opened in the app, else last modified on disk; "name" = A→Z. */
export function sortLibrary(items: LibraryItem[], sort: LibrarySort, opened: Record<string, number> = {}): LibraryItem[] {
  const seen = new Set<string>();
  const unique = items.filter((i) => !seen.has(i.path) && seen.add(i.path));
  const recency = (i: LibraryItem) => Math.max(opened[i.path] ?? 0, i.modified);
  return unique.sort((a, b) =>
    sort === "name" ? a.name.localeCompare(b.name, "es", { sensitivity: "base" }) : recency(b) - recency(a),
  );
}

/** Adds a root folder unless it, or a folder containing it, is already there. */
export function addRoot(roots: string[], root: string): string[] {
  const norm = (p: string) => p.replace(/[\\/]+$/, "");
  const r = norm(root);
  if (roots.some((x) => r === norm(x) || r.startsWith(norm(x) + "/") || r.startsWith(norm(x) + "\\"))) return roots;
  return [...roots.filter((x) => !norm(x).startsWith(r + "/") && !norm(x).startsWith(r + "\\")), r];
}

const SCRATCH = /^(work|tmp|temp|test|tests|copy|copies|backup|old|legacy|audit|scratch)$/i;
const scratchDepth = (p: string) => p.split(/[\\/]/).filter((s) => SCRATCH.test(s)).length;

/** Projects with the same name are copies: keep one (outside work/test/tmp folders first, then newest) and count the rest. */
export function hideCopies(items: LibraryItem[]): { item: LibraryItem; copies: number }[] {
  const groups = new Map<string, LibraryItem[]>();
  for (const i of items) {
    const k = i.name.trim().toLowerCase();
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const best = (g: LibraryItem[]) => [...g].sort((a, b) => scratchDepth(a.path) - scratchDepth(b.path) || b.modified - a.modified)[0]!;
  return items.flatMap((i) => {
    const g = groups.get(i.name.trim().toLowerCase())!;
    return best(g) === i ? [{ item: i, copies: g.length - 1 }] : [];
  });
}
