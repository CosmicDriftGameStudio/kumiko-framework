import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { createTestRedis, type TestRedis } from "@cosmicdrift/kumiko-testing/stack";
import { generateId } from "../../utils/index.ts";
import {
  createDefaultSseBroker,
  createRedisSseBroker,
  isRedisSseBroker,
  type RedisSseBroker,
} from "../redis-sse-broker.ts";
import type { SseEvent } from "../sse-broker.ts";

let testRedis: TestRedis;
// keyPrefix on testRedis.redis does not apply to pub/sub channel names
// (stack/redis.ts), so isolation from other parallel test files comes from
// generateId()-suffixed channel/userId values below, not from the prefix.
const brokers: RedisSseBroker[] = [];

function trackedBroker(options: { channelPrefix?: string } = {}): RedisSseBroker {
  const broker = createRedisSseBroker({ redisUrl: testRedis.redisUrl, ...options });
  brokers.push(broker);
  return broker;
}

function collectEvents(broker: Pick<RedisSseBroker, "addClient">, channel: string): SseEvent[] {
  const received: SseEvent[] = [];
  broker.addClient(
    channel,
    (event) => received.push(event),
    () => {},
  );
  return received;
}

function invalidationFlag(
  broker: RedisSseBroker,
  userId: string,
  identity?: Parameters<RedisSseBroker["subscribeAccessInvalidation"]>[2],
): { fired: boolean } {
  const flag = { fired: false };
  broker.subscribeAccessInvalidation(
    userId,
    () => {
      flag.fired = true;
    },
    identity,
  );
  return flag;
}

// A foreign publisher on the shared namespace, bypassing the broker's own wire format.
async function withRawPublisher(
  run: (publish: (channel: string, message: string) => Promise<number>) => Promise<void>,
): Promise<void> {
  const raw = new (await import("ioredis")).default(testRedis.redisUrl);
  try {
    await run((channel, message) => raw.publish(channel, message));
  } finally {
    raw.disconnect();
  }
}

beforeAll(async () => {
  testRedis = await createTestRedis();
});

afterAll(async () => {
  await testRedis.cleanup();
});

afterEach(async () => {
  await Promise.all(brokers.splice(0).map((b) => b.close()));
});

describe("createRedisSseBroker", () => {
  test("pushToChannel on one broker reaches a client registered on another (cross-pod fanout)", async () => {
    const podA = trackedBroker();
    const podB = trackedBroker();
    const channel = `test-channel-${generateId()}`;
    const received = collectEvents(podA, channel);

    // Retry the publish inside the predicate, not just the wait: Pub/Sub
    // does not buffer for a subscriber whose psubscribe ack hasn't landed
    // yet (a one-time race right after broker construction, not
    // reproducible once real traffic starts seconds after boot) — a single
    // fire-and-check would be flaky rather than proving the real property.
    await waitFor(async () => {
      await podB.pushToChannel(channel, { type: "unit.updated", data: { id: "1" } });
      return received.length >= 1;
    });
    expect(received[0]).toEqual({ type: "unit.updated", data: { id: "1" } });
  });

  test("publishAccessInvalidation rejects when Redis is unreachable, so the consumer can fail and be redelivered", async () => {
    const broker = createRedisSseBroker({ redisUrl: testRedis.redisUrl });
    await broker.close();
    await expect(broker.publishAccessInvalidation(`user-${generateId()}`)).rejects.toThrow();
  });

  test("channelPrefix isolates brokers sharing one Redis; same prefix still fans out", async () => {
    const appA = trackedBroker({ channelPrefix: "appA:" });
    const appAOtherPod = trackedBroker({ channelPrefix: "appA:" });
    const appB = trackedBroker({ channelPrefix: "appB:" });
    const channel = `test-channel-${generateId()}`;
    const received = collectEvents(appA, channel);

    // appB publishes first; the same-prefix publish after it acts as the positive control,
    // so by the time it arrives a leaked appB event would already be in `received`.
    await waitFor(async () => {
      await appB.pushToChannel(channel, { type: "leak", data: {} });
      await appAOtherPod.pushToChannel(channel, { type: "own", data: {} });
      return received.some((e) => e.type === "own");
    });
    expect(received.some((e) => e.type === "leak")).toBe(false);
  });

  test("publishAccessInvalidation on one broker fires subscribeAccessInvalidation listeners on another", async () => {
    const podA = trackedBroker();
    const podB = trackedBroker();
    const userId = `user-${generateId()}`;
    const listener = invalidationFlag(podA, userId);

    await waitFor(() => {
      void podB.publishAccessInvalidation(userId);
      return listener.fired;
    });
    expect(listener.fired).toBe(true);
  });

  test("a client on channel A never receives an event published to channel B (no cross-tenant leak)", async () => {
    const podA = trackedBroker();
    const podB = trackedBroker();
    const channelA = `tenant-a-${generateId()}`;
    const channelB = `tenant-b-${generateId()}`;
    const receivedOnA = collectEvents(podA, channelA);
    // Control channel: with a dead subscription the negative assertion below would pass vacuously.
    const receivedOnControl = collectEvents(podA, channelB);

    await waitFor(async () => {
      await podB.pushToChannel(channelB, { type: "unit.updated", data: { id: "leak-probe" } });
      return receivedOnControl.length >= 1;
    });
    expect(receivedOnA).toHaveLength(0);
  });

  test("subscribeAccessInvalidation for one user is never fired by an invalidation for another user", async () => {
    const podA = trackedBroker();
    const podB = trackedBroker();
    const userA = `user-a-${generateId()}`;
    const userB = `user-b-${generateId()}`;
    const listenerA = invalidationFlag(podA, userA);
    const controlB = invalidationFlag(podA, userB);

    await waitFor(() => {
      void podB.publishAccessInvalidation(userB);
      return controlB.fired;
    });
    expect(listenerA.fired).toBe(false);
  });

  test("publishAccessInvalidation with an all-except-session scope spares only the listener whose own sid matches exactly", async () => {
    const podA = trackedBroker();
    const podB = trackedBroker();
    const userId = `user-${generateId()}`;
    const sidKept = `sid-kept-${generateId()}`;
    const sidAlreadyRevoked = `sid-already-revoked-${generateId()}`;
    const kept = invalidationFlag(podA, userId, { sid: sidKept });
    // No sid — mirrors a PAT/bearer stream, always invalidated (fail-closed).
    const sidless = invalidationFlag(podA, userId);
    // Mirrors a session already revoked through an eventless path (plain logout): must still close.
    const alreadyRevoked = invalidationFlag(podA, userId, { sid: sidAlreadyRevoked });

    await waitFor(() => {
      void podB.publishAccessInvalidation(userId, {
        kind: "all-except-session",
        keptSessionId: sidKept,
      });
      return sidless.fired && alreadyRevoked.fired;
    });
    // Asserted after the control listeners fired for the same publish: the sid really was spared.
    expect(kept.fired).toBe(false);
  });

  test("publishAccessInvalidation with a sessions scope closes only the matching sid, spares an unrelated sid and a PAT listener", async () => {
    const podA = trackedBroker();
    const podB = trackedBroker();
    const userId = `user-${generateId()}`;
    const sidTarget = `sid-target-${generateId()}`;
    const sidOther = `sid-other-${generateId()}`;
    const target = invalidationFlag(podA, userId, { sid: sidTarget });
    const other = invalidationFlag(podA, userId, { sid: sidOther });
    const pat = invalidationFlag(podA, userId, { patTokenId: `tok-${generateId()}` });

    await waitFor(() => {
      void podB.publishAccessInvalidation(userId, { kind: "sessions", sessionIds: [sidTarget] });
      return target.fired;
    });
    expect(other.fired).toBe(false);
    expect(pat.fired).toBe(false);
  });

  test("a legacy unscoped invalidation message (bare `1`, pre-scoping pod) still invalidates every listener, sid or not", async () => {
    const podA = trackedBroker();
    const userId = `user-${generateId()}`;
    const withSid = invalidationFlag(podA, userId, { sid: `sid-${generateId()}` });

    await withRawPublisher(async (publish) => {
      await waitFor(async () => {
        await publish(`kumiko:sse:inval:${userId}`, JSON.stringify(1));
        return withSid.fired;
      });
      expect(withSid.fired).toBe(true);
    });
  });

  test("a malformed sessions-scope wire payload (empty sessionIds, no keptSessionId key) falls back to userwide", async () => {
    const podA = trackedBroker();
    const userId = `user-${generateId()}`;
    const listener = invalidationFlag(podA, userId);

    await withRawPublisher(async (publish) => {
      await waitFor(async () => {
        const payload = JSON.stringify({ scope: "sessions", sessionIds: [] });
        await publish(`kumiko:sse:inval:${userId}`, payload);
        return listener.fired;
      });
      expect(listener.fired).toBe(true);
    });
  });

  test("a malformed message on the channel namespace is dropped, not thrown, and does not kill delivery", async () => {
    const podA = trackedBroker();
    const channel = `test-channel-${generateId()}`;
    const received = collectEvents(podA, channel);

    await withRawPublisher(async (publish) => {
      await waitFor(async () => {
        // Not valid JSON: a misbehaving publisher on the shared kumiko:sse:* namespace.
        await publish(`kumiko:sse:ch:${channel}`, "not-json{{{");
        // Broker must still be alive: a real event right after must arrive.
        await podA.pushToChannel(channel, { type: "unit.updated", data: { id: "after-garbage" } });
        return received.length >= 1;
      });
      expect(received[0]).toEqual({ type: "unit.updated", data: { id: "after-garbage" } });
    });
  });
});

describe("createDefaultSseBroker", () => {
  test("builds a Redis-backed broker under REDIS_URL that participates in cross-pod fanout", async () => {
    const { sseBroker, ownedRedisSseBroker } = createDefaultSseBroker({
      REDIS_URL: testRedis.redisUrl,
    });
    expect(ownedRedisSseBroker).toBeDefined();
    expect(isRedisSseBroker(sseBroker)).toBe(true);
    if (ownedRedisSseBroker) brokers.push(ownedRedisSseBroker);

    const otherPod = trackedBroker();
    const channel = `default-broker-${generateId()}`;
    const received = collectEvents(otherPod, channel);

    await waitFor(async () => {
      await sseBroker.pushToChannel(channel, { type: "unit.updated", data: { id: "1" } });
      return received.length >= 1;
    });
    expect(received[0]).toEqual({ type: "unit.updated", data: { id: "1" } });
  });

  test("falls back to the in-memory broker without REDIS_URL", () => {
    const { sseBroker, ownedRedisSseBroker } = createDefaultSseBroker({});
    expect(ownedRedisSseBroker).toBeUndefined();
    expect(isRedisSseBroker(sseBroker)).toBe(false);
  });
});
