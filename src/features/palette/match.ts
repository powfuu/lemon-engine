export type Scope = "all" | "action" | "asset" | "file" | "project" | "chat";

const PREFIXES: [string, Scope][] = [["opf", "file"], ["op", "asset"], ["proj", "project"], ["chat", "chat"], [">", "action"]];

/** "op heroe" → assets, "opf stage" → code files, "proj" → projects, "chat" → conversations, "> x" → actions. */
export function parseQuery(q: string): { scope: Scope; term: string } {
  const t = q.trimStart();
  for (const [p, scope] of PREFIXES) {
    if (t === p || t.startsWith(`${p} `) || (p === ">" && t.startsWith(">"))) return { scope, term: t.slice(p.length).trim() };
  }
  return { scope: "all", term: t.trim() };
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Subsequence match score (higher is better), null when `term` isn't contained in order. */
export function fuzzy(term: string, text: string): number | null {
  const q = norm(term);
  if (!q) return 0;
  const s = norm(text);
  const direct = s.indexOf(q);
  if (direct >= 0) {
    // Contiguous hit: big bonus, earlier and at a word/path start is better.
    const boundary = direct === 0 || /[\s/_.\-]/.test(s[direct - 1]!) ? 30 : 0;
    return 1000 + boundary - direct - s.length * 0.1;
  }
  let score = 0;
  let last = -1;
  for (const ch of q) {
    const i = s.indexOf(ch, last + 1);
    if (i < 0) return null;
    score += i === last + 1 ? 8 : 1;
    last = i;
  }
  return score - s.length * 0.1;
}

/** Items sorted by match quality (stable), non-matches dropped. */
export function rank<T>(items: T[], term: string, text: (t: T) => string, limit = 50): T[] {
  return items
    .map((it, i) => ({ it, i, s: fuzzy(term, text(it)) }))
    .filter((x): x is { it: T; i: number; s: number } => x.s !== null)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.it);
}
