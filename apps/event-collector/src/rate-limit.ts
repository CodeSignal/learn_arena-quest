export interface RateLimitOptions {
  /** Events one player may send in any one-minute window. */
  perMinute: number;
  /** Players remembered at once. Past this, the oldest windows are forgotten. */
  maxKeys: number;
  now: () => number;
}

interface Window {
  startedAt: number;
  count: number;
}

const MINUTE_MS = 60_000;

/**
 * A fixed one-minute window per player, held in memory. It protects the
 * sandbox from a client stuck in a loop; it is not a security boundary. The
 * memory it uses is bounded however many player ids are sent.
 */
export function createRateLimiter(options: RateLimitOptions): (key: string) => boolean {
  const windows = new Map<string, Window>();

  function forgetExpired(now: number): void {
    for (const [key, window] of windows) {
      if (now - window.startedAt >= MINUTE_MS) {
        windows.delete(key);
      }
    }
    // Still full of live windows: drop the oldest. A Map keeps insertion order.
    for (const key of windows.keys()) {
      if (windows.size < options.maxKeys) {
        break;
      }
      windows.delete(key);
    }
  }

  return (key) => {
    const now = options.now();
    let window = windows.get(key);
    if (!window || now - window.startedAt >= MINUTE_MS) {
      if (!window && windows.size >= options.maxKeys) {
        forgetExpired(now);
      }
      window = { startedAt: now, count: 0 };
      windows.delete(key);
      windows.set(key, window);
    }
    if (window.count >= options.perMinute) {
      return false;
    }
    window.count += 1;
    return true;
  };
}
