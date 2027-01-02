import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sleep, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { createTestRedis, type TestRedis } from "@cosmicdrift/kumiko-testing/stack";
import { generateId } from "../../utils/index.ts";
import { createEventDedup } from "../event-dedup.ts";
import {
  createIdempotencyGuard,
  IDEMPOTENCY_TTL_SECONDS,
  SECRET_RESULT_TTL_SECONDS,
} from "../idempotency.ts";
import { RedisKeys } from "../redis-keys.ts";

let testRedis: TestRedis;
beforeAll(async () => {
  testRedis = await createTestRedis();
});
afterAll(() => testRedis.cleanup());

const KEY_ABSENT = -2;
// The TTLs below are 1 s; this bounds each wait at 3 s instead of a fixed sleep.
const untilExpired = { delays: Array.from({ length: 60 }, () => 50) };

const expectTtlOfAtMostOneSecond = async (key: string) =>
  expect(await testRedis.redis.pttl(key)).toBeWithin(1, 1001);

/** Whether `promise` settles within `ms`. */
const settlesWithin = (promise: Promise<unknown>, ms: number) =>
  Promise.race([promise.then(() => true), sleep(ms).then(() => false)]);

describe("idempotency guard", () => {
  type GuardOptions = Parameters<typeof createIdempotencyGuard>[1];

  /** One request as its callers see it. */
  function request(
    options: GuardOptions = {},
    { tenantId = generateId(), userId = generateId(), requestId = generateId() } = {},
  ) {
    const guard = createIdempotencyGuard(testRedis.redis, options);
    const key = `${RedisKeys.idempotency}${tenantId}:${userId}:${requestId}`;
    const check = () => guard.check(tenantId, userId, requestId);
    return {
      identity: { tenantId, userId, requestId },
      key,
      check,
      async acquire() {
        const result = await check();
        if (result.status !== "acquired") throw new Error(`expected the lock: ${result.status}`);
        const { token } = result;
        return {
          store: (data: unknown) =>
            guard.store(tenantId, userId, requestId, token, { isSuccess: true, data }),
          release: () => guard.release(tenantId, userId, requestId, token),
          keepAlive: () => guard.keepPendingAlive(tenantId, userId, requestId, token),
        };
      },
      async expectCached(data: unknown, result = check()) {
        const cached = await result;
        if (cached.status !== "cached") throw new Error(`expected a result: ${cached.status}`);
        expect(JSON.parse(cached.result)).toEqual({ isSuccess: true, data });
      },
      expired: () =>
        waitFor(async () => expect(await testRedis.redis.pttl(key)).toBe(KEY_ABSENT), untilExpired),
      /** Without a renewal the PTTL only falls, so every rise is a renewal by the heartbeat. */
      async renewed(times: number) {
        let previous = Number.POSITIVE_INFINITY;
        let renewals = 0;
        await waitFor(
          async () => {
            const pttl = await testRedis.redis.pttl(key);
            if (pttl > previous) renewals++;
            previous = pttl;
            expect(renewals).toBeGreaterThanOrEqual(times);
          },
          { delays: Array.from({ length: 80 }, () => 50) },
        );
      },
    };
  }

  test("a guard without its own ttl keeps a result for the documented time", async () => {
    const { acquire, key } = request();
    await (await acquire()).store("done");
    const ttl = await testRedis.redis.ttl(key);
    expect(ttl).toBeWithin(IDEMPOTENCY_TTL_SECONDS - 5, IDEMPOTENCY_TTL_SECONDS + 1);
  });

  test("a result with a lower cap is kept only that long", async () => {
    const { identity, check, key } = request();
    const guard = createIdempotencyGuard(testRedis.redis);
    const first = await check();
    if (first.status !== "acquired") throw new Error(`expected the lock: ${first.status}`);
    const { tenantId, userId, requestId } = identity;
    await guard.store(tenantId, userId, requestId, first.token, {}, SECRET_RESULT_TTL_SECONDS);
    expect(await testRedis.redis.ttl(key)).toBeWithin(1, SECRET_RESULT_TTL_SECONDS + 1);
  });

  test("a repeated request gets the stored result until the TTL is over", async () => {
    const repeated = request({ ttlSeconds: 1 });
    await (await repeated.acquire()).store({ id: 1 });
    await repeated.expectCached({ id: 1 });
    await expectTtlOfAtMostOneSecond(repeated.key);

    await repeated.expired();
    await repeated.acquire();
  });

  test("without options the result is kept as well", async () => {
    const repeated = request();
    await (await repeated.acquire()).store({ id: 1 });
    await repeated.expectCached({ id: 1 });
  });

  test("keepPendingAlive holds the lock past its TTL so the owner can still store", async () => {
    const slow = request({ pendingTtlSeconds: 1 });
    const owner = await slow.acquire();
    const stop = owner.keepAlive();
    try {
      // Renewals come every 333 ms: four of them take longer than the TTL of 1 s.
      await slow.renewed(4);
      await owner.store("late");
    } finally {
      stop();
    }
    await slow.expectCached("late");
  });

  test("once stopped, the lock expires on its TTL", async () => {
    const slow = request({ pendingTtlSeconds: 1 });
    const stop = (await slow.acquire()).keepAlive();
    await slow.renewed(1);
    stop();
    await expectTtlOfAtMostOneSecond(slow.key);
    // check() on a pending lock waits for seconds itself, so the key is watched instead.
    await slow.expired();
    await slow.acquire();
  });

  test("a parallel call waits for the first one's result", async () => {
    const parallel = request({ pendingTtlSeconds: 5, pollIntervalMs: 20, waitTimeoutMs: 3_000 });
    const owner = await parallel.acquire();
    const second = parallel.check();
    expect(await settlesWithin(second, 85)).toBe(false);

    await owner.store({ id: 99 });
    await parallel.expectCached({ id: 99 }, second);
  });

  test("a wait timeout below the TTL of the lock does not run the request twice", async () => {
    const slow = request({ pendingTtlSeconds: 1, waitTimeoutMs: 100, pollIntervalMs: 20 });
    const owner = await slow.acquire();
    const second = slow.check();
    // Longer than the wait timeout, shorter than the TTL.
    await sleep(300);
    await owner.store("slow-handler");
    await slow.expectCached("slow-handler", second);
  });

  test("a waiting call takes over the lock of a crashed handler", async () => {
    const crashed = request({ pendingTtlSeconds: 1, pollIntervalMs: 50, waitTimeoutMs: 3_000 });
    await crashed.acquire();
    await crashed.acquire();
  });

  test("a waiting call takes over a released lock at once", async () => {
    const released = request({ pendingTtlSeconds: 5, pollIntervalMs: 20, waitTimeoutMs: 10_000 });
    const owner = await released.acquire();
    const waiting = released.acquire();
    await owner.release();
    expect(await settlesWithin(waiting, 500)).toBe(true);
  });

  test.each(["store", "release"] as const)(
    "a late %s() leaves the new owner alone",
    async (act) => {
      const reclaimed = request({ pendingTtlSeconds: 1, waitTimeoutMs: 6_000, pollIntervalMs: 20 });
      const late = await reclaimed.acquire();
      await reclaimed.expired();
      const owner = await reclaimed.acquire();
      const token = await testRedis.redis.get(reclaimed.key);
      await late[act]("late");
      expect(await testRedis.redis.get(reclaimed.key)).toBe(token);

      await owner.store("new owner");
      await late[act]("late");
      await reclaimed.expectCached("new owner");
    },
  );

  test("the same request id of another tenant or user is another request", async () => {
    const own = request();
    await (await own.acquire()).store("own");
    const { tenantId, requestId } = own.identity;
    await request({}, { requestId }).acquire();
    await request({}, { requestId, tenantId }).acquire();
    await own.expectCached("own");
  });
});

describe("event dedup", () => {
  test("an event is acquired once, whatever happens to others", async () => {
    const dedup = createEventDedup(testRedis.redis);
    expect(await dedup.tryAcquire("evt-a")).toBe(true);
    expect(await dedup.tryAcquire("evt-a")).toBe(false);
    expect(await dedup.tryAcquire("evt-b")).toBe(true);
  });

  test("it can be acquired again after the TTL", async () => {
    const dedup = createEventDedup(testRedis.redis, { ttlSeconds: 1 });
    expect(await dedup.tryAcquire("evt-ttl")).toBe(true);
    expect(await dedup.tryAcquire("evt-ttl")).toBe(false);
    await expectTtlOfAtMostOneSecond(`${RedisKeys.eventDedup}evt-ttl`);
    await waitFor(async () => expect(await dedup.tryAcquire("evt-ttl")).toBe(true), untilExpired);
  });

  test("only one of several at once acquires it", async () => {
    const dedup = createEventDedup(testRedis.redis);
    const results = await Promise.all(["evt-c", "evt-c", "evt-c"].map(dedup.tryAcquire));
    expect(results.toSorted()).toEqual([false, false, true]);
  });
});
