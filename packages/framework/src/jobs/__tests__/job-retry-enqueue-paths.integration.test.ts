// buildRetryBullOpts (attempts/backoff derived from a job's
// `retries`/`backoff`) was only wired into dispatch() and handleEvent().
// Cron, runOnBoot, the perTenant wrapper, its fanned-out children, and the
// sequential re-enqueue path all called queue.add() without it, so a job
// with `retries` set still failed for good on its very first error when
// reached through any of those paths. Where a fresh job could also rerun the
// handler (a new cron tick, a sequential re-enqueue), the test asserts a
// SECOND attempt on the SAME BullMQ job id — "the handler ran again
// eventually" would pass without the fix there.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue } from "bullmq";
import { createRegistry, defineFeature, type JobDefinition } from "../../engine/index.ts";
import type { AppContext, TenantId } from "../../engine/types/index.ts";
import {
  bootJobIdForJobName,
  createJobRunner,
  type JobRunner,
  type JobRunnerOptions,
} from "../job-runner.ts";
import { purgeRawRedisKeys } from "./purge-raw-redis-keys.ts";
import { waitForNoPendingJobs } from "./wait-for-no-pending-jobs.ts";

let testRedis: TestRedis;

beforeAll(async () => {
  testRedis = await createTestRedis();
});

afterAll(async () => {
  await testRedis.cleanup();
});

const manual = { manual: true } as const;

type Start = { name: string; jobId: string; attempt: number | undefined };
type Run = { runner: JobRunner; queue: Queue; starts: Start[] };

function maxAttemptByJob(starts: Start[]): Map<string, number> {
  const byJob = new Map<string, number>();
  for (const s of starts) byJob.set(s.jobId, Math.max(byJob.get(s.jobId) ?? 0, s.attempt ?? 0));
  return byJob;
}

async function withRunner(
  featureName: string,
  job: JobDefinition,
  run: (ctx: Run) => Promise<void>,
  options: Partial<JobRunnerOptions> = {},
): Promise<void> {
  const feature = defineFeature(featureName, (r) => {
    r.job(job);
  });
  const queueNamePrefix = testRunQueueNamePrefix(`kumiko-test-${featureName}`);
  const starts: Start[] = [];
  const runner = createJobRunner({
    registry: createRegistry([feature]),
    context: {} satisfies AppContext,
    redisUrl: testRedis.redisUrl,
    consumerLane: "worker",
    queueNamePrefix,
    onJobStart: (name, jobId, meta) => {
      starts.push({ name, jobId, attempt: meta.attempt });
    },
    ...options,
  });
  const { host, port } = testRedis.redis.options;
  const queue = new Queue(`${queueNamePrefix}-worker`, { connection: { host, port } });
  // A post-close 'error' is otherwise unhandled and bun:test attributes it to the next test.
  queue.on("error", () => {});

  try {
    await runner.start();
    await run({ runner, queue, starts });
  } finally {
    await queue.close();
    await runner.stop();
    // Cron leaves its repeatable scheduler firing into a stopped worker if not purged.
    await purgeRawRedisKeys(testRedis.redisUrl, `bull:${queueNamePrefix}-worker:*`);
  }
}

// Holds the first run until released; `calls()` counts every run.
function firstRunGate(afterGate: (call: number) => void = () => {}) {
  let callCount = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const handler = async () => {
    callCount += 1;
    const call = callCount;
    if (call === 1) await gate;
    else afterGate(call);
  };
  return { handler, calls: () => callCount, release: () => release() };
}

function failsFirstCall(): JobDefinition["handler"] {
  let callCount = 0;
  return async () => {
    callCount += 1;
    if (callCount === 1) throw new Error("fails on first run");
  };
}

describe("job retries on every enqueue path", () => {
  test("cron: a job with retries recovers via a second attempt on the same job id", async () => {
    await withRunner(
      "retrycron",
      { name: "flaky", trigger: { cron: "* * * * * *" }, retries: 1, handler: failsFirstCall() },
      async ({ starts }) => {
        await waitFor(
          () => {
            const attempts = [...maxAttemptByJob(starts).values()];
            expect(attempts.some((attempt) => attempt >= 2)).toBe(true);
          },
          { delays: [500, 1000, 2000, 3000] },
        );
      },
    );
  });

  test("runOnBoot: a job with retries recovers via a second attempt on the boot job id", async () => {
    const bootJob = { name: "flaky", trigger: manual, runOnBoot: true, retries: 1 };
    await withRunner("retryboot", { ...bootJob, handler: failsFirstCall() }, async ({ starts }) => {
      const expectedJobId = bootJobIdForJobName("retryboot:job:flaky");
      await waitFor(() => {
        const attempts = starts.filter((s) => s.jobId === expectedJobId).map((s) => s.attempt);
        expect(attempts).toContain(2);
      });
    });
  });

  test("perTenant child: a job with retries recovers per tenant via a second attempt", async () => {
    const callCountByTenant = new Map<string, number>();
    const tenants = ["retry-child-a", "retry-child-b"] as TenantId[];
    await withRunner(
      "retrychild",
      {
        name: "flaky",
        trigger: manual,
        perTenant: true,
        retries: 1,
        handler: async (_payload, ctx) => {
          const tenantId = String(ctx.systemUser.tenantId);
          const count = (callCountByTenant.get(tenantId) ?? 0) + 1;
          callCountByTenant.set(tenantId, count);
          if (count === 1) throw new Error(`fails on first attempt for ${tenantId}`);
        },
      },
      async ({ runner, starts }) => {
        await runner.dispatch("retrychild:job:flaky");
        await waitFor(() => {
          for (const tenantId of tenants) expect(callCountByTenant.get(tenantId)).toBe(2);
        });
        const childStarts = starts.filter((s) => s.name === "retrychild:job:flaky");
        const attempts = [...maxAttemptByJob(childStarts).values()];
        expect(attempts.some((attempt) => attempt >= 2)).toBe(true);
      },
      { getActiveTenantIds: async () => tenants },
    );
  });

  test("perTenant wrapper: retries a getActiveTenantIds failure without fanning out twice", async () => {
    const tenants = ["retry-wrapper-a", "retry-wrapper-b"] as TenantId[];
    const handlerCalls = new Map<string, number>();
    let getActiveTenantIdsCalls = 0;
    const expectOneCallPerTenant = () => {
      for (const tenantId of tenants) expect(handlerCalls.get(tenantId)).toBe(1);
    };
    await withRunner(
      "retrywrapper",
      {
        name: "fanout",
        trigger: manual,
        perTenant: true,
        retries: 1,
        handler: async (_payload, ctx) => {
          const tenantId = String(ctx.systemUser.tenantId);
          handlerCalls.set(tenantId, (handlerCalls.get(tenantId) ?? 0) + 1);
        },
      },
      async ({ runner }) => {
        await runner.dispatch("retrywrapper:job:fanout");
        await waitFor(expectOneCallPerTenant);
        // A late second fan-out would be a no-op on the stable child job ids, but
        // nothing should even attempt one here.
        await waitForNoPendingJobs(runner);
        expectOneCallPerTenant();
        expect(getActiveTenantIdsCalls).toBe(2);
      },
      {
        getActiveTenantIds: async () => {
          getActiveTenantIdsCalls += 1;
          if (getActiveTenantIdsCalls === 1) {
            throw new Error("fails resolving tenants on first attempt");
          }
          return tenants;
        },
      },
    );
  });

  test("sequential re-enqueue: a job with retries recovers on the re-enqueued job id", async () => {
    const gate = firstRunGate((call) => {
      if (call === 2) throw new Error("fails on second call (first retry slot)");
    });
    await withRunner(
      "retryseq",
      {
        name: "flaky",
        trigger: manual,
        concurrency: "sequential",
        retries: 1,
        handler: gate.handler,
      },
      async ({ runner, queue, starts }) => {
        const firstJobId = await runner.dispatch("retryseq:job:flaky");
        const secondJobId = await runner.dispatch("retryseq:job:flaky");

        await waitFor(() => {
          expect(gate.calls()).toBeGreaterThanOrEqual(1);
        });
        // The second dispatch's re-enqueue must have landed as delayed before the gate
        // opens, otherwise there may be nothing left to retry.
        await waitFor(
          async () => {
            const delayed = await queue.getDelayed();
            expect(delayed.some((j) => j.name === "retryseq:job:flaky")).toBe(true);
          },
          { delays: [100, 200, 400, 800] },
        );

        gate.release();

        await waitFor(() => {
          const byJob = maxAttemptByJob(starts);
          expect(byJob.get(secondJobId)).toBeGreaterThanOrEqual(2);
          expect(byJob.size).toBe(2);
          expect(byJob.has(firstJobId)).toBe(true);
        });
      },
    );
  });

  test("sequential lock wait: the waiting job is delayed in place, no job per retry", async () => {
    const gate = firstRunGate();
    const retryDelays = { delays: [200, 400, 800, 1600] };
    await withRunner(
      "seqwait",
      { name: "slow", trigger: manual, concurrency: "sequential", handler: gate.handler },
      async ({ runner, queue, starts }) => {
        try {
          const firstJobId = await runner.dispatch("seqwait:job:slow");
          await waitFor(() => {
            expect(gate.calls()).toBe(1);
          });
          const secondJobId = await runner.dispatch("seqwait:job:slow");

          // Several 200 ms lock retries pass while the first run holds the lock.
          await waitFor(async () => {
            const waiting = (await queue.getDelayed()).find((j) => j.id === secondJobId);
            expect(waiting?.attemptsStarted ?? 0).toBeGreaterThanOrEqual(3);
          }, retryDelays);

          gate.release();
          await waitFor(async () => {
            expect((await queue.getJobCounts("completed"))["completed"]).toBe(2);
          }, retryDelays);

          expect(starts.map((s) => s.jobId)).toEqual([firstJobId, secondJobId]);
          const counts = await queue.getJobCounts("completed", "waiting", "delayed", "active");
          expect(counts).toMatchObject({ completed: 2, waiting: 0, delayed: 0, active: 0 });
        } finally {
          gate.release();
        }
      },
    );
  });
});
