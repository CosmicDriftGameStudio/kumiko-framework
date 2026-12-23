import { expect, test } from "bun:test";
import { createDevServerStop } from "../create-kumiko-server-shutdown.ts";

test("a second stop() joins the first teardown instead of running another", async () => {
  let teardowns = 0;
  const countTeardown = async (): Promise<void> => {
    teardowns += 1;
  };
  // A persistent DB keeps its job queues, so the stack's Redis client is never duplicated.
  const duplicate = (): never => {
    throw new Error("unexpected duplicate()");
  };
  const stop = createDevServerStop({
    watcherAbort: new AbortController(),
    killTailwind: undefined,
    server: undefined,
    stack: { cleanup: countTeardown, redis: { redis: { duplicate } } },
    devJobRunners: { runners: [], stop: countTeardown },
    dbMode: { devDbName: "d", persistentDb: true, jobQueueNamePrefix: "j", sseChannelPrefix: "s" },
    ownedRedisSseBroker: undefined,
  });

  const first = stop();

  expect(stop()).toBe(first);
  await first;
  await stop();
  expect(teardowns).toBe(2);
});
