import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue } from "bullmq";
import { createRegistry, defineFeature, type JobDefinition } from "../../engine/index.ts";
import type { AppContext } from "../../engine/types/index.ts";
import {
  bootJobIdForJobName,
  createJobRunner,
  type JobRunner,
  type JobRunnerOptions,
} from "../job-runner.ts";
import { purgeRawRedisKeys } from "./purge-raw-redis-keys.ts";

let testRedis: TestRedis;

beforeAll(async () => {
  testRedis = await createTestRedis();
});

afterAll(async () => {
  await testRedis.cleanup();
});

const manual = { manual: true } as const;

// Does not start the runner: some cases expect start() itself to reject.
async function withRunner(
  featureName: string,
  job: JobDefinition,
  run: (runner: JobRunner, queue: Queue) => Promise<void>,
  hooks: Partial<JobRunnerOptions> = {},
): Promise<void> {
  const feature = defineFeature(featureName, (r) => {
    r.job(job);
  });
  const queueNamePrefix = testRunQueueNamePrefix(`kumiko-test-defer-${featureName}`);
  const runner = createJobRunner({
    registry: createRegistry([feature]),
    context: {} satisfies AppContext,
    redisUrl: testRedis.redisUrl,
    consumerLane: "worker",
    queueNamePrefix,
    ...hooks,
  });
  const queue = new Queue(`${queueNamePrefix}-worker`, {
    connection: { url: testRedis.redisUrl },
  });
  // A late connection error after close would otherwise be blamed on the next test.
  queue.on("error", () => {});
  try {
    await run(runner, queue);
  } finally {
    await queue.close();
    await runner.stop();
    await purgeRawRedisKeys(testRedis.redisUrl, `bull:${queueNamePrefix}-worker:*`);
  }
}

describe("ctx.defer", () => {
  test("defers twice without spending an attempt or failing a run, then succeeds", async () => {
    let runs = 0;
    const attemptsSeen: Array<number | undefined> = [];
    const events: string[] = [];
    const record = (event: string) => () => {
      events.push(event);
    };
    await withRunner(
      "deferok",
      {
        name: "busy",
        trigger: manual,
        runOnBoot: true,
        retries: 1,
        concurrency: "sequential",
        handler: async (_payload, ctx) => {
          runs += 1;
          if (runs <= 2) return ctx.defer(50);
        },
      },
      async (runner, queue) => {
        await runner.start();
        await waitFor(() => expect(events).toContain("complete"));
        expect(events).toEqual(["start", "deferred", "start", "deferred", "start", "complete"]);
        expect(attemptsSeen).toEqual([1, 1, 1]);
        // onJobComplete fires inside the processor, before BullMQ persists completion and
        // attemptsMade.
        await waitFor(async () => {
          const job = await queue.getJob(bootJobIdForJobName("deferok:job:busy"));
          expect(await job?.getState()).toBe("completed");
          expect(job?.attemptsMade).toBe(1);
          expect(job?.data["_handlerDeferCount"]).toBe(2);
        });
      },
      {
        onJobStart: (_name, _id, meta) => {
          attemptsSeen.push(meta.attempt);
          events.push("start");
        },
        onJobDeferred: record("deferred"),
        onJobComplete: record("complete"),
        onJobFailed: record("failed"),
      },
    );
  });

  test("exceeding maxDefers fails the run with a clear message", async () => {
    const failures: string[] = [];
    let deferred = 0;
    await withRunner(
      "defercap",
      {
        name: "forever",
        trigger: manual,
        runOnBoot: true,
        maxDefers: 2,
        retries: 2,
        handler: async (_payload, ctx) => ctx.defer(30),
      },
      async (runner, queue) => {
        await runner.start();
        await waitFor(() => expect(failures.length).toBe(1));
        expect(failures[0]).toContain("maxDefers");
        expect(deferred).toBe(2);
        // "failed" is terminal; a pending retry would show up as delayed/waiting.
        await waitFor(async () => {
          const job = await queue.getJob(bootJobIdForJobName("defercap:job:forever"));
          expect(await job?.getState()).toBe("failed");
        });
        expect(failures).toHaveLength(1);
      },
      {
        onJobDeferred: () => {
          deferred += 1;
        },
        onJobFailed: (_name, _id, error) => {
          failures.push(error);
        },
      },
    );
  });

  test("ctx.canDefer turns false once maxDefers is used up, so the handler can finish", async () => {
    const canDeferSeen: boolean[] = [];
    const failures: string[] = [];
    let completed = 0;
    await withRunner(
      "defercan",
      {
        name: "budgeted",
        trigger: manual,
        runOnBoot: true,
        maxDefers: 2,
        retries: 0,
        handler: async (_payload, ctx) => {
          canDeferSeen.push(ctx.canDefer);
          if (ctx.canDefer) return ctx.defer(30);
        },
      },
      async (runner) => {
        await runner.start();
        await waitFor(() => expect(completed).toBe(1));
        expect(canDeferSeen).toEqual([true, true, false]);
        expect(failures).toHaveLength(0);
      },
      {
        onJobComplete: () => {
          completed += 1;
        },
        onJobFailed: (_name, _id, error) => {
          failures.push(error);
        },
      },
    );
  });

  test("an inline boot gate run sees canDefer false", async () => {
    const canDeferSeen: boolean[] = [];
    await withRunner(
      "defercaninline",
      {
        name: "gate",
        trigger: manual,
        bootGate: true,
        handler: async (_payload, ctx) => {
          canDeferSeen.push(ctx.canDefer);
        },
      },
      async (runner) => {
        await runner.start();
        expect(canDeferSeen).toEqual([false]);
      },
    );
  });

  test("a throwing onJobDeferred hook still defers and records no failure", async () => {
    let runs = 0;
    let failed = 0;
    let completed = 0;
    await withRunner(
      "deferhook",
      {
        name: "busy",
        trigger: manual,
        runOnBoot: true,
        handler: async (_payload, ctx) => {
          runs += 1;
          if (runs === 1) return ctx.defer(30);
        },
      },
      async (runner) => {
        await runner.start();
        await waitFor(() => expect(completed).toBe(1));
        expect(runs).toBe(2);
        expect(failed).toBe(0);
      },
      {
        onJobDeferred: () => {
          throw new Error("run log unreachable");
        },
        onJobComplete: () => {
          completed += 1;
        },
        onJobFailed: () => {
          failed += 1;
        },
      },
    );
  });

  test("an inline boot gate cannot defer", async () => {
    await withRunner(
      "deferinline",
      {
        name: "gate",
        trigger: manual,
        bootGate: true,
        handler: async (_payload, ctx) => ctx.defer(10),
      },
      async (runner) => {
        await expect(runner.start()).rejects.toThrow("ctx.defer needs a queued run");
      },
    );
  });

  test("a non-positive defer delay fails the run", async () => {
    const failures: string[] = [];
    await withRunner(
      "deferzero",
      {
        name: "zero",
        trigger: manual,
        runOnBoot: true,
        handler: async (_payload, ctx) => ctx.defer(0),
      },
      async (runner) => {
        await runner.start();
        await waitFor(() => expect(failures).toHaveLength(1));
        expect(failures[0]).toContain("ctx.defer needs a positive integer delay");
      },
      {
        onJobFailed: (_name, _id, error) => {
          failures.push(error);
        },
      },
    );
  });
});
