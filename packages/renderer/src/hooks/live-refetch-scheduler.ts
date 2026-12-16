export const LIVE_REFETCH_COALESCE_MS = 250;
export const LIVE_REFETCH_MAX_GAP_MS = 3_000;
export const LIVE_REFETCH_INSTANT_RUNS = 3;

export type LiveRefetchScheduler = {
  readonly trigger: () => void;
  readonly dispose: () => void;
};

// A burst collapses into one trailing run, an event during a run queues one follow-up. Under a
// sustained stream the gap doubles up to the maximum, else open lists hit the server's rate limit.
export function createLiveRefetchScheduler(
  run: () => Promise<void> | void,
  windowMs: number = LIVE_REFETCH_COALESCE_MS,
): LiveRefetchScheduler {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight = false;
  let rerunQueued = false;
  let disposed = false;
  let runsInStream = 0;
  let lastRunEndedAt = 0;

  const gapMs = (): number => {
    const doublings = Math.max(0, runsInStream - LIVE_REFETCH_INSTANT_RUNS + 1);
    return Math.min(LIVE_REFETCH_MAX_GAP_MS, windowMs * 2 ** doublings);
  };

  const schedule = (): void => {
    const sinceLastRunMs = Math.max(0, Date.now() - lastRunEndedAt);
    timer = setTimeout(() => void fire(), Math.max(windowMs, gapMs() - sinceLastRunMs));
  };

  const fire = async (): Promise<void> => {
    timer = undefined;
    inFlight = true;
    runsInStream += 1;
    try {
      await run();
    } catch {
      // The caller surfaces its own load errors in state; a failed run must
      // neither become an unhandled rejection nor drop the queued follow-up.
    } finally {
      inFlight = false;
      lastRunEndedAt = Date.now();
    }
    if (rerunQueued && !disposed) {
      rerunQueued = false;
      if (runsInStream < LIVE_REFETCH_INSTANT_RUNS) await fire();
      else schedule();
    }
  };

  return {
    trigger: () => {
      // skip: the subscriber is gone
      if (disposed) return;
      if (inFlight) {
        rerunQueued = true;
        // skip: the queued follow-up run covers this event
        return;
      }
      // skip: a trailing run is already scheduled and will cover this event
      if (timer !== undefined) return;
      if (Date.now() - lastRunEndedAt >= LIVE_REFETCH_MAX_GAP_MS) runsInStream = 0;
      schedule();
    },
    dispose: () => {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}
