import { describe, expect, test } from "bun:test";
import { createDevServerStop } from "../create-kumiko-server-shutdown.ts";

describe("createDevServerStop", () => {
  test("a second stop() joins the first teardown instead of running another", async () => {
    let stackCleanups = 0;
    let runnerStops = 0;
    const stop = createDevServerStop({
      watcherAbort: new AbortController(),
      killTailwind: undefined,
      server: undefined,
      stack: {
        cleanup: async () => {
          stackCleanups += 1;
        },
        redis: {
          redis: {
            duplicate: () => {
              throw new Error("a persistent DB keeps its job queues");
            },
          },
        },
      },
      devJobRunners: {
        runners: [],
        stop: async () => {
          runnerStops += 1;
        },
      },
      dbMode: {
        devDbName: "dev",
        persistentDb: true,
        jobQueueNamePrefix: "dev-jobs",
        sseChannelPrefix: "dev-sse",
      },
      ownedRedisSseBroker: undefined,
    });

    const first = stop();
    const second = stop();

    expect(second).toBe(first);
    await first;
    await stop();
    expect({ stackCleanups, runnerStops }).toEqual({ stackCleanups: 1, runnerStops: 1 });
  });
});
