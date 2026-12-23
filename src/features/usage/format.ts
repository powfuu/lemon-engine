/** Human label for when a Codex limit window resets (Unix seconds), always with the local hour. */
export function formatReset(unix: number, now: Date = new Date()): string {
  if (!unix) return "";
  const d = new Date(unix * 1000);
  const time = d.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  if (now.toDateString() === d.toDateString()) return `se renueva a las ${time}`;
  const day = d.toLocaleDateString("es", { weekday: "long", day: "numeric" });
  return `se renueva el ${day} a las ${time}`;
}

/**
 * Freshness of the usage reading from its ISO timestamp. Codex only writes limits when it makes a
 * request, so the panel can hold the last known value for a while; this makes that explicit.
 * Empty when there is no timestamp.
 */
export function formatAge(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const mins = Math.max(0, Math.round((now.getTime() - then) / 60000));
  if (mins < 1) return "al día";
  if (mins < 60) return `hace ${mins} min`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `hace ${hrs} h`;
  const days = Math.round(hrs / 24);
  return days === 1 ? "hace 1 día" : `hace ${days} días`;
}

/** The reading is old enough that the user should not trust it as current. */
export function isStale(iso: string | null, now: Date = new Date()): boolean {
  if (!iso) return false;
  const then = new Date(iso).getTime();
  return Number.isFinite(then) && now.getTime() - then > 30 * 60 * 1000;
}
