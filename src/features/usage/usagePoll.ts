export const USAGE_POLL_MS = 5000;
/** Keep the refresh icon visibly spinning on every load, even when the IPC answers fast. */
export const USAGE_SPIN_MS = 300;

export interface UsagePollOptions<T> {
  load: () => Promise<T>;
  onData: (data: T) => void;
  onRefreshing: (refreshing: boolean) => void;
  intervalMs?: number;
  spinMs?: number;
}

export interface UsagePoll {
  refresh: () => Promise<void>;
  stop: () => void;
}

/** Periodically reloads usage; never overlaps loads and flags the refresh icon on each one. */
export function startUsagePolling<T>(options: UsagePollOptions<T>): UsagePoll {
  const { load, onData, onRefreshing, intervalMs = USAGE_POLL_MS, spinMs = USAGE_SPIN_MS } = options;
  let stopped = false;
  let inFlight: Promise<void> | null = null;

  const refresh = (): Promise<void> => {
    if (stopped) return Promise.resolve();
    if (inFlight) return inFlight;
    onRefreshing(true);
    const started = Date.now();
    inFlight = (async () => {
      try {
        const data = await load();
        if (!stopped) onData(data);
      } catch {
        // A failed refresh keeps the last values on screen.
      } finally {
        const wait = Math.max(0, spinMs - (Date.now() - started));
        if (wait) await new Promise((r) => setTimeout(r, wait));
        inFlight = null;
        if (!stopped) onRefreshing(false);
      }
    })();
    return inFlight;
  };

  void refresh();
  const timer = setInterval(() => void refresh(), intervalMs);
  return {
    refresh,
    stop: () => {
      stopped = true;
      clearInterval(timer);
      onRefreshing(false);
    },
  };
}
