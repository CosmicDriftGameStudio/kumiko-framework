// What several processes coordinate through Redis: event dedup and the distributed lock.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { createTestRedis, type TestRedis } from "@cosmicdrift/kumiko-testing/stack";
import { generateId } from "../../utils/index.ts";
import { createDistributedLock } from "../distributed-lock.ts";
import { createEventDedup } from "../event-dedup.ts";
import { RedisKeys } from "../redis-keys.ts";

let testRedis: TestRedis;
beforeAll(async () => {
  testRedis = await createTestRedis();
});
afterAll(() => testRedis.cleanup());

test("dedup lets each event id through once; versions are independent", async () => {
  const dedup = createEventDedup(testRedis.redis, { ttlSeconds: 10 });
  expect(await dedup.tryAcquire("handler:5:1:postSave")).toBe(true);
  expect(await dedup.tryAcquire("handler:5:2:postSave")).toBe(true);
  expect(await dedup.tryAcquire("handler:5:1:postSave")).toBe(false);
});

describe("distributed lock", () => {
  /** A lock of its own per test, held with `ttlSeconds`. */
  async function heldLock(ttlSeconds?: number) {
    const lock = createDistributedLock(testRedis.redis);
    const key = generateId();
    const acquire = () => lock.acquire(key, ttlSeconds ? { ttlSeconds } : {});
    const token = await acquire();
    if (!token) throw new Error("a fresh lock must be free");
    const remainingMs = () => testRedis.redis.pttl(`${RedisKeys.lock}${key}`);
    return { lock, key, token, acquire, remainingMs };
  }

  test("is held by one owner until that one releases it", async () => {
    const { lock, key, token, acquire } = await heldLock();
    expect(await acquire()).toBeNull();

    expect(await lock.release(key, "wrong-token")).toBe(false);
    expect(await acquire()).toBeNull();

    expect(await lock.release(key, token)).toBe(true);
    expect(await acquire()).toEqual(expect.any(String));
  });

  test("expires after its TTL", async () => {
    const { acquire, remainingMs } = await heldLock(1);
    expect(await acquire()).toBeNull();
    expect(await remainingMs()).toBeWithin(1, 1001);

    await waitFor(async () => expect(await acquire()).toEqual(expect.any(String)), {
      delays: Array.from({ length: 60 }, () => 50),
    });
  });

  test("renew extends the TTL for the owning token only", async () => {
    const { lock, key, token, acquire, remainingMs } = await heldLock(1);
    expect(await lock.renew(key, "wrong-token", 5)).toBe(false);
    expect(await remainingMs()).toBeWithin(1, 1001);

    expect(await lock.renew(key, token, 5)).toBe(true);
    expect(await remainingMs()).toBeWithin(4001, 5001);
    expect(await acquire()).toBeNull();
  });

  test("renew with ttlSeconds 0 fails and keeps the lock", async () => {
    const { lock, key, token, acquire } = await heldLock(5);
    expect(await lock.renew(key, token, 0)).toBe(false);
    expect(await acquire()).toBeNull();
  });

  test("renew of an absent key fails", async () => {
    const lock = createDistributedLock(testRedis.redis);
    expect(await lock.renew(generateId(), "some-token", 5)).toBe(false);
  });
});
