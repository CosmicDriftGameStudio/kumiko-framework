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
const pods: (RedisSseBroker | undefined)[] = [];

beforeAll(async () => {
  testRedis = await createTestRedis();
});
afterAll(() => testRedis.cleanup());
afterEach(() => Promise.all(pods.splice(0).map((pod) => pod?.close())));

function startPod(channelPrefix?: string): RedisSseBroker {
  const pod = createRedisSseBroker({
    redisUrl: testRedis.redisUrl,
    ...(channelPrefix && { channelPrefix }),
  });
  pods.push(pod);
  return pod;
}

// Redis channels ignore the key prefix of the test Redis, so parallel files only stay apart
// because every channel and user is new.
const newName = (kind: string) => `${kind}-${generateId()}`;

function eventsOn(pod: RedisSseBroker, channel: string): SseEvent[] {
  const received: SseEvent[] = [];
  const onEvent = (event: SseEvent) => void received.push(event);
  pod.addClient(channel, onEvent, () => {});
  return received;
}

// Publishes again on every try: Redis keeps nothing for a subscriber whose subscription is not
// confirmed yet, which happens only right after a pod starts.
const publishUntil = (arrived: () => boolean, publish: () => Promise<unknown>) =>
  waitFor(async () => {
    await publish();
    return arrived();
  });

const event = (id: string): SseEvent => ({ type: "unit.updated", data: { id } });

describe("events between pods", () => {
  test("an event reaches the clients of its channel on another pod, and no others", async () => {
    const [listening, publishing] = [startPod(), startPod()];
    const channel = newName("tenant-a");
    const received = eventsOn(listening, channel);
    const receivedElsewhere = eventsOn(listening, newName("tenant-b"));
    await publishUntil(
      () => received.length > 0,
      async () => publishing.pushToChannel(channel, event("1")),
    );
    expect(received[0]).toEqual(event("1"));
    expect(receivedElsewhere).toEqual([]);
  });

  test("channelPrefix keeps apps on one Redis apart, not the pods of one app", async () => {
    const [listening, samePrefix] = [startPod("appA:"), startPod("appA:")];
    const otherPrefix = startPod("appB:");
    const channel = newName("channel");
    const received = eventsOn(listening, channel);
    // The foreign event goes first, so a leak would be here before the own event.
    await publishUntil(
      () => received.some(({ data }) => Bun.deepEquals(data, event("own").data)),
      async () => {
        await otherPrefix.pushToChannel(channel, event("leak"));
        await samePrefix.pushToChannel(channel, event("own"));
      },
    );
    expect(received).not.toContainEqual(event("leak"));
  });

  test("a message that is not JSON is dropped, and the next event still arrives", async () => {
    const pod = startPod();
    const channel = newName("channel");
    const received = eventsOn(pod, channel);
    await publishUntil(
      () => received.length > 0,
      async () => {
        await testRedis.redis.publish(`kumiko:sse:ch:${channel}`, "not-json{{{");
        await pod.pushToChannel(channel, event("after-garbage"));
      },
    );
    expect(received[0]).toEqual(event("after-garbage"));
  });
});

describe("access invalidation between pods", () => {
  type Publish = (pod: RedisSseBroker, userId: string) => unknown;
  const raw =
    (message: unknown): Publish =>
    (_pod, userId) =>
      testRedis.redis.publish(`kumiko:sse:inval:${userId}`, JSON.stringify(message));

  const EVERY_STREAM = ["session-1", "session-2", "no session", "access token"];

  test.each<[string, Publish, string[]]>([
    ["without a scope", (pod, userId) => pod.publishAccessInvalidation(userId), EVERY_STREAM],
    [
      // session-2 may be one that ended without an event, by a plain logout: it must close too.
      "for all but session-1",
      (pod, userId) =>
        pod.publishAccessInvalidation(userId, {
          kind: "all-except-session",
          keptSessionId: "session-1",
        }),
      ["session-2", "no session", "access token"],
    ],
    [
      "for session-1",
      (pod, userId) =>
        pod.publishAccessInvalidation(userId, { kind: "sessions", sessionIds: ["session-1"] }),
      ["session-1", "no session"],
    ],
    ["in the format of pods before scopes existed", raw(1), EVERY_STREAM],
    ["for an empty session list", raw({ scope: "sessions", sessionIds: [] }), EVERY_STREAM],
  ])("%s closes exactly the streams it means", async (_scope, publish, closing) => {
    const [listening, publishing] = [startPod(), startPod()];
    const userId = newName("user");
    const closed = new Set<string>();
    const watch = (
      stream: string,
      identity?: Parameters<RedisSseBroker["subscribeAccessInvalidation"]>[2],
      owner = userId,
    ) => listening.subscribeAccessInvalidation(owner, () => void closed.add(stream), identity);
    watch("another user", undefined, newName("user"));
    watch("session-1", { sid: "session-1" });
    watch("session-2", { sid: "session-2" });
    watch("no session");
    watch("access token", { patTokenId: "token-1" });

    await publishUntil(
      () => closing.every((stream) => closed.has(stream)),
      async () => publish(publishing, userId),
    );
    expect([...closed].sort()).toEqual([...closing].sort());
  });

  test("fails when Redis is unreachable, so that the consumer gets the event again", async () => {
    const pod = createRedisSseBroker({ redisUrl: testRedis.redisUrl });
    await pod.close();
    await expect(pod.publishAccessInvalidation(newName("user"))).rejects.toThrow();
  });
});

test("closing a pod again waits for the same end and does not fail", async () => {
  const pod = startPod();
  let ended = false;
  const first = pod.close().then(() => {
    ended = true;
  });

  await pod.close();
  expect(ended).toBe(true);
  await first;
  await expect(pod.close()).resolves.toBeUndefined();
});

describe("createDefaultSseBroker", () => {
  test("with REDIS_URL its events reach other pods", async () => {
    const environment = { REDIS_URL: testRedis.redisUrl };
    const { sseBroker, ownedRedisSseBroker } = createDefaultSseBroker(environment);
    pods.push(ownedRedisSseBroker);
    expect(ownedRedisSseBroker).toBeDefined();
    expect(isRedisSseBroker(sseBroker)).toBe(true);
    const channel = newName("channel");
    const received = eventsOn(startPod(), channel);
    await publishUntil(
      () => received.length > 0,
      async () => sseBroker.pushToChannel(channel, event("1")),
    );
    expect(received[0]).toEqual(event("1"));
  });

  test("without REDIS_URL it stays in memory", () => {
    const { sseBroker, ownedRedisSseBroker } = createDefaultSseBroker({});
    expect(ownedRedisSseBroker).toBeUndefined();
    expect(isRedisSseBroker(sseBroker)).toBe(false);
  });
});
