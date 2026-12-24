import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  createLiveRefetchScheduler,
  LIVE_REFETCH_COALESCE_MS,
  LIVE_REFETCH_INSTANT_RUNS,
  LIVE_REFETCH_MAX_GAP_MS,
} from "../live-refetch-scheduler.ts";

async function advance(ms: number): Promise<void> {
  jest.advanceTimersByTime(ms);
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe("createLiveRefetchScheduler", () => {
  test("a failing run neither rejects unhandled nor drops the queued follow-up", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      let runs = 0;
      let releaseFirst: () => void = () => {};
      const scheduler = createLiveRefetchScheduler(async () => {
        runs += 1;
        if (runs === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
          throw new Error("load failed");
        }
      }, 1);
      scheduler.trigger();
      await Bun.sleep(10);
      expect(runs).toBe(1);
      // Event lands while the first run is in flight, then that run fails.
      scheduler.trigger();
      releaseFirst();
      await Bun.sleep(10);
      expect(runs).toBe(2);
      expect(unhandled).toStrictEqual([]);
      scheduler.dispose();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

describe("createLiveRefetchScheduler under a sustained stream", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const EVENT_EVERY_MS = 50;

  async function stream(trigger: () => void, durationMs: number): Promise<void> {
    for (let elapsed = 0; elapsed < durationMs; elapsed += EVENT_EVERY_MS) {
      trigger();
      await advance(EVENT_EVERY_MS);
    }
  }

  test("one minute of constant events stays near one run per maximum gap", async () => {
    let runs = 0;
    const scheduler = createLiveRefetchScheduler(() => {
      runs += 1;
    });
    await stream(scheduler.trigger, 60_000);
    expect(runs).toBeGreaterThanOrEqual(18);
    expect(runs).toBeLessThanOrEqual(26);
    scheduler.dispose();
  });

  test("events landing during every run do not chain runs without a gap", async () => {
    let runs = 0;
    const scheduler = createLiveRefetchScheduler(() => {
      runs += 1;
      scheduler.trigger();
    });
    scheduler.trigger();
    await stream(() => {}, 60_000);
    expect(runs).toBeGreaterThanOrEqual(18);
    expect(runs).toBeLessThanOrEqual(26);
    scheduler.dispose();
  });

  test("the gap counts from the last run, so an edit every two seconds waits at most the rest of it", async () => {
    let runs = 0;
    const scheduler = createLiveRefetchScheduler(() => {
      runs += 1;
    });
    const restOfGapMs = LIVE_REFETCH_MAX_GAP_MS - 2_000;
    for (let i = 1; i <= 10; i++) {
      scheduler.trigger();
      await advance(restOfGapMs);
      expect(runs).toBe(i);
      await advance(2_000);
    }
    scheduler.dispose();
  });

  test("the last event of a stream is still refetched, and a quiet pause restores the short window", async () => {
    let runs = 0;
    const scheduler = createLiveRefetchScheduler(() => {
      runs += 1;
    });
    await stream(scheduler.trigger, 20_000);
    const afterStream = runs;
    scheduler.trigger();
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    expect(runs).toBe(afterStream + 1);

    await advance(LIVE_REFETCH_MAX_GAP_MS);
    for (let i = 1; i <= LIVE_REFETCH_INSTANT_RUNS; i++) {
      scheduler.trigger();
      await advance(LIVE_REFETCH_COALESCE_MS);
      expect(runs).toBe(afterStream + 1 + i);
    }
    scheduler.dispose();
  });
});
