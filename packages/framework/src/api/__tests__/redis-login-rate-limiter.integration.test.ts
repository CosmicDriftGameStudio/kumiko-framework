import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTestRedis, type TestRedis } from "@cosmicdrift/kumiko-testing/stack";
import type { Redis } from "ioredis";
import { createRedisLoginRateLimiter } from "../auth-routes.ts";

type Limiter = ReturnType<typeof createRedisLoginRateLimiter>;

const MINUTE = 60_000;
const COUNTER = "kumiko:auth:ratelimit:login:k";
const WINDOW_ID = `${COUNTER}:w`;

let testRedis: TestRedis;
beforeAll(async () => {
  testRedis = await createTestRedis();
});
afterAll(() => testRedis.cleanup());
beforeEach(() => testRedis.flushNamespace());

const limiterFor = (maxAttempts: number, windowMs = MINUTE, namespace?: string) =>
  createRedisLoginRateLimiter(testRedis.redis, maxAttempts, windowMs, namespace);

/** Whether each of `times` attempts in a row was allowed. */
async function attempts(limiter: Limiter, times: number, key = "k"): Promise<boolean[]> {
  const allowed: boolean[] = [];
  for (let sent = 0; sent < times; sent++) allowed.push(await limiter.check(key));
  return allowed;
}

async function reserve(limiter: Limiter): Promise<string> {
  const reservation = await limiter.reserve?.("k");
  if (!reservation) throw new Error("the Redis limiter must support reserve");
  return reservation.window;
}

describe("counting attempts", () => {
  test("allows maxAttempts per key, then none until reset", async () => {
    const limiter = limiterFor(3);
    expect(await attempts(limiter, 4)).toEqual([true, true, true, false]);
    expect(await attempts(limiter, 4, "other")).toEqual([true, true, true, false]);
    await limiter.reset("k");
    expect(await testRedis.redis.exists(COUNTER, WINDOW_ID)).toBe(0);
    expect(await attempts(limiter, 1)).toEqual([true]);
    expect(await attempts(limiter, 1, "other")).toEqual([false]);
  });

  test("limiters with different namespaces do not share a counter", async () => {
    expect(await attempts(limiterFor(1, MINUTE, "login"), 1)).toEqual([true]);
    expect(await attempts(limiterFor(1, MINUTE, "mfa-verify"), 1)).toEqual([true]);
  });

  test("a new window starts from zero", async () => {
    const limiter = limiterFor(1, 150);
    expect(await attempts(limiter, 2)).toEqual([true, false]);
    await Bun.sleep(200);
    expect(await attempts(limiter, 1)).toEqual([true]);
  });
});

describe("refund", () => {
  test("gives an attempt back, keeps the window and never goes below zero", async () => {
    const limiter = limiterFor(2);
    const window = await reserve(limiter);
    expect(await attempts(limiter, 2)).toEqual([true, false]);
    await limiter.refund?.("k", window);
    await limiter.refund?.("k", window);
    expect(await testRedis.redis.get(COUNTER)).toBe("1");
    expect(await testRedis.redis.pttl(COUNTER)).toBeGreaterThan(0);
    expect(await attempts(limiter, 1)).toEqual([true]);
    for (const _refund of [1, 2, 3]) await limiter.refund?.("k", window);
    expect(await testRedis.redis.get(COUNTER)).toBe("0");
  });

  test("creates nothing for a key without attempts", async () => {
    const limiter = limiterFor(2);
    expect(limiter.refund).toBeDefined();
    await limiter.refund?.("k", "unknown-window");
    expect(await testRedis.redis.exists(COUNTER, WINDOW_ID)).toBe(0);
  });

  test("of a window that is over leaves the new one alone", async () => {
    const limiter = limiterFor(2, 150);
    const window = await reserve(limiter);
    await Bun.sleep(200);
    expect(await attempts(limiter, 2)).toEqual([true, true]);
    await limiter.refund?.("k", window);
    expect(await attempts(limiter, 1)).toEqual([false]);
  });
});

// INCR and PEXPIRE as two commands left the counter without a TTL, and so the key locked for
// good, when the process died between them.
describe("the counter always expires", () => {
  // A TTL alone would not tell the two-command version apart, so this looks at the commands.
  test("an attempt is one atomic script, not INCR and PEXPIRE", async () => {
    const { redis } = testRedis;
    const sent: string[] = [];
    const recorded = (command: "eval" | "incr" | "pexpire") => ({
      value: (...args: unknown[]) => {
        sent.push(command);
        return Reflect.apply(redis[command], redis, args);
      },
    });
    const recordingRedis: Redis = Object.create(redis, {
      eval: recorded("eval"),
      incr: recorded("incr"),
      pexpire: recorded("pexpire"),
    });
    const limiter = createRedisLoginRateLimiter(recordingRedis, 3, MINUTE);
    expect(await attempts(limiter, 1)).toEqual([true]);
    expect(sent).toEqual(["eval"]);
    expect(await redis.pttl(COUNTER)).toBeGreaterThan(0);
  });

  test("a counter left without a TTL gets one at the next attempt", async () => {
    await testRedis.redis.incr(COUNTER);
    expect(await testRedis.redis.pttl(COUNTER)).toBe(-1);
    await attempts(limiterFor(5), 1);
    expect(await testRedis.redis.pttl(COUNTER)).toBeGreaterThan(0);
  });
});

describe("the reply of the script", () => {
  // The real connection stays the prototype; only eval is replaced.
  const limiterReading = (reply: unknown) =>
    createRedisLoginRateLimiter(
      Object.create(testRedis.redis, { eval: { value: async () => reply } }),
      3,
      MINUTE,
    );

  test("may hold the count as text", async () => {
    expect(await attempts(limiterReading(["3", "w"]), 1)).toEqual([true]);
    expect(await attempts(limiterReading([4, "w"]), 1)).toEqual([false]);
  });

  // Read as a number, some of these would count as an allowed attempt.
  test.each([
    ["null", null, "redis reserve script returned null, expected [integer, window id]"],
    ["a count without window id", 1, "expected [integer, window id]"],
    ["an empty count", ["", "w"], "expected [integer, window id]"],
    ["a fractional count", ["1.5", "w"], "expected [integer, window id]"],
  ])("%s is an error", async (_case, reply, message) => {
    await expect(limiterReading(reply).check("k")).rejects.toThrow(message);
  });
});
