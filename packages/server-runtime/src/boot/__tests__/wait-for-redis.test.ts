import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { waitForRedisReady } from "../wait-for-redis";

function redisDouble(status: string) {
  const emitter = new EventEmitter();
  return {
    emitter,
    redis: {
      status,
      once: (event: "ready", listener: () => void) => emitter.once(event, listener),
      off: (event: "ready", listener: () => void) => emitter.off(event, listener),
    },
  };
}

describe("waitForRedisReady", () => {
  test("returns at once when the client is already ready", async () => {
    const { redis } = redisDouble("ready");
    await expect(waitForRedisReady(redis, { processName: "t" })).resolves.toBeUndefined();
  });

  test("resolves only after the client reports ready", async () => {
    const { redis, emitter } = redisDouble("connect");
    let resolved = false;
    const wait = waitForRedisReady(redis, { processName: "t", timeoutMs: 1_000 }).then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);
    emitter.emit("ready");
    await wait;
    expect(resolved).toBe(true);
    expect(emitter.listenerCount("ready")).toBe(0);
  });

  test("aborts with a message naming Redis when it never becomes ready", async () => {
    const { redis, emitter } = redisDouble("connect");
    await expect(waitForRedisReady(redis, { processName: "t", timeoutMs: 5 })).rejects.toThrow(
      /Redis not ready within 5ms \(status: connect\)/,
    );
    expect(emitter.listenerCount("ready")).toBe(0);
  });
});
