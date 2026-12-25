import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createInMemoryLoginRateLimiter,
  inMemoryLoginRateLimiterFallback,
} from "../auth-routes.ts";
import { authApp } from "./auth-stage.ts";

const START = Date.parse("2026-01-01T00:00:00Z");
beforeEach(() => setSystemTime(new Date(START)));
afterEach(() => setSystemTime());

function limiterOf(...args: Parameters<typeof createInMemoryLoginRateLimiter>) {
  const limiter = createInMemoryLoginRateLimiter(...args);
  const { reserve, refund } = limiter;
  if (!reserve || !refund) throw new Error("in-memory limiter must support reserve and refund");
  const checkAll = async (...keys: string[]) => {
    const allowed: boolean[] = [];
    for (const key of keys) allowed.push(await limiter.check(key));
    return allowed;
  };
  return { checkAll, reserve: reserve.bind(limiter), refund: refund.bind(limiter) };
}

// maxAttempts=1 makes every key a probe: a second check passes only if the entry left the map.
describe("createInMemoryLoginRateLimiter: sweep and cap", () => {
  test("expired entries are swept before the cap can evict a fresh key", async () => {
    const { checkAll } = limiterOf(1, 50, { maxEntries: 2, sweepThreshold: 2 });
    expect(await checkAll("old1", "old2")).toEqual([true, true]);
    setSystemTime(new Date(START + 60));
    expect(await checkAll("new1", "new2", "new1")).toEqual([true, true, false]);
  });

  test("the cap drops the oldest entry, not the newest", async () => {
    const { checkAll } = limiterOf(1, 60_000, { maxEntries: 3, sweepThreshold: 10_000 });
    expect(await checkAll("k1", "k2", "k3", "k4")).toEqual([true, true, true, true]);
    expect(await checkAll("k1", "k4")).toEqual([true, false]);
  });
});

describe("createInMemoryLoginRateLimiter: refund", () => {
  test("gives back one reserved slot", async () => {
    const { checkAll, reserve, refund } = limiterOf(1, 60_000);
    const { allowed, window } = await reserve("k");
    expect(allowed).toBe(true);
    expect(await checkAll("k")).toEqual([false]);
    await refund("k", window);
    expect(await checkAll("k", "k")).toEqual([true, false]);
  });

  test("a blocked reservation names the same window as the one that counted", async () => {
    const { reserve } = limiterOf(1, 60_000);
    const { window } = await reserve("k");
    expect(await reserve("k")).toEqual({ allowed: false, window, retryAfterSeconds: 60 });
  });

  test("reports the time left in the running window, not the window length", async () => {
    const { reserve } = limiterOf(1, 60_000);
    await reserve("k");
    setSystemTime(new Date(START + 45_500));
    expect((await reserve("k")).retryAfterSeconds).toBe(15);
  });

  test("on an unknown key it changes nothing", async () => {
    const { checkAll, refund } = limiterOf(1, 60_000);
    await refund("unknown", "1");
    expect(await checkAll("unknown", "unknown")).toEqual([true, false]);
  });

  test("at count zero it does not go negative", async () => {
    const { checkAll, reserve, refund } = limiterOf(1, 60_000);
    const { window } = await reserve("k");
    await refund("k", window);
    await refund("k", window);
    expect(await checkAll("k", "k")).toEqual([true, false]);
  });

  test("after the window expired it leaves no stale or pre-decremented entry", async () => {
    const { checkAll, reserve, refund } = limiterOf(2, 1_000);
    await reserve("k");
    const { window } = await reserve("k");
    setSystemTime(new Date(START + 2_000));
    await refund("k", window);
    expect(await checkAll("k", "k", "k")).toEqual([true, true, false]);
  });

  test("a refund of an expired window does not shrink the counter of the new one", async () => {
    const { checkAll, reserve, refund } = limiterOf(2, 1_000);
    const { window } = await reserve("k");
    setSystemTime(new Date(START + 2_000));
    expect(await checkAll("k", "k")).toEqual([true, true]);
    await refund("k", window);
    expect(await checkAll("k")).toEqual([false]);
  });
});

describe("the in-memory fallback", () => {
  const build = (loginRateLimit: null | undefined) => () => authApp({ loginRateLimit });

  test("outside production it limits in memory", async () => {
    const limiter = await withEnv({ NODE_ENV: "test" }, inMemoryLoginRateLimiterFallback);
    expect(await limiter.check("k")).toBe(true);
  });

  test("in production it throws instead of silently limiting per replica", async () => {
    await withEnv({ NODE_ENV: "production" }, () => {
      expect(inMemoryLoginRateLimiterFallback).toThrow(/createRedisLoginRateLimiter/);
      expect(build(undefined)).toThrow(/createRedisLoginRateLimiter/);
      expect(build(null)).not.toThrow();
    });
  });
});
