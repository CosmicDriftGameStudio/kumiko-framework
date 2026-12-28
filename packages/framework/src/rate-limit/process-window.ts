// Per-process fixed window: the floor where the shared Redis limiter cannot be asked.

const MAX_TRACKED_KEYS = 10_000;

export type ProcessWindowHit = { readonly count: number; readonly resetAtMs: number };

export type ProcessWindows = {
  hit(key: string, cost: number, windowMs: number): ProcessWindowHit;
  /** The running window without booking anything; undefined when none is open. */
  peek(key: string): ProcessWindowHit | undefined;
};

export function createProcessWindows(now: () => number = Date.now): ProcessWindows {
  const windows = new Map<string, { count: number; resetAtMs: number }>();

  function evictExpired(nowMs: number): void {
    if (windows.size > MAX_TRACKED_KEYS) {
      for (const [key, window] of windows) {
        if (nowMs >= window.resetAtMs) windows.delete(key);
      }
    }
    // Map keeps insertion order and touched keys are re-inserted, so the front is the least recently
    // seen; clear() would let an attacker rotating addresses reset every other IP's window.
    for (const key of windows.keys()) {
      if (windows.size <= MAX_TRACKED_KEYS) break;
      windows.delete(key);
    }
  }

  function openWindow(key: string, nowMs: number) {
    const window = windows.get(key);
    return window && nowMs < window.resetAtMs ? window : undefined;
  }

  return {
    peek: (key) => openWindow(key, now()),
    hit(key, cost, windowMs) {
      const nowMs = now();
      evictExpired(nowMs);
      const window = openWindow(key, nowMs) ?? { count: 0, resetAtMs: nowMs + windowMs };
      window.count += cost;
      windows.delete(key);
      windows.set(key, window);
      return window;
    },
  };
}
