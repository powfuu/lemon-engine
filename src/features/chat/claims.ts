/** Per-path write claims so parallel agent threads never clobber each other. Pure, one JS thread. */
const owners = new Map<string, string>();
// Windows and macOS filesystems are case-insensitive by default.
const isWin = typeof navigator !== "undefined" && /Windows|Mac/.test(navigator.userAgent);

const keyOf = (path: string) => {
  const k = path.trim().replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^(\.\/)+/, "");
  return isWin ? k.toLowerCase() : k;
};

/** Returns the owner thread id when another *busy* thread holds the path; otherwise claims it. */
export function claim(path: string, threadId: string, isBusy: (t: string) => boolean): string | null {
  const k = keyOf(path);
  const owner = owners.get(k);
  if (owner && owner !== threadId && isBusy(owner)) return owner;
  owners.set(k, threadId);
  return null;
}

export function releaseAll(threadId: string) {
  for (const [k, v] of owners) if (v === threadId) owners.delete(k);
}

export const resetClaims = () => owners.clear();
