// Failures that happen before the handler span exists (unknown job, fan-out
// setup) must still reach onJobFailed and the process log.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue } from "bullmq";
import { createRegistry, defineFeature, type JobDefinition } from "../../engine/index.ts";
import type { TenantId } from "../../engine/types/index.ts";
import type { Logger } from "../../logging/types.ts";
import { createJobRunner, type JobRunner, type JobRunnerOptions } from "../job-runner.ts";
import { purgeRawRedisKeys } from "./purge-raw-redis-keys.ts";

let testRedis: TestRedis;

beforeAll(async () => {
  testRedis = await createTestRedis();
});

afterAll(async () => {
  await testRedis.cleanup();
});

type LogEntry = { readonly msg: string; readonly data: Record<string, unknown> | undefined };
type Failure = { readonly jobName: string; readonly error: string };
type Run = {
  runner: JobRunner;
  queue: Queue;
  failures: Failure[];
  errors: LogEntry[];
  failedLines: () => LogEntry[];
};

const manual = { manual: true } as const;
const noop = async () => {};

// Records onJobFailed calls and error log lines. Does not start the runner.
async function withRunner(
  featureName: string,
  job: JobDefinition,
  run: (ctx: Run) => Promise<void>,
  options: Partial<JobRunnerOptions> = {},
): Promise<void> {
  const errors: LogEntry[] = [];
  const log: Logger = {
    error: (msg: string, data?: Record<string, unknown>) => {
      errors.push({ msg, data });
    },
    warn: () => {},
    info: () => {},
    debug: () => {},
    child: () => log,
  };
  const failures: Failure[] = [];
  const feature = defineFeature(featureName, (r) => {
    r.job(job);
  });
  const queueNamePrefix = testRunQueueNamePrefix(`kumiko-test-prerun-${featureName}`);
  const runner = createJobRunner({
    registry: createRegistry([feature]),
    context: { log },
    redisUrl: testRedis.redisUrl,
    consumerLane: "worker",
    queueNamePrefix,
    onJobFailed: (jobName, _id, error) => {
      failures.push({ jobName, error });
    },
    ...options,
  });
  const { host, port, db } = testRedis.redis.options;
  const queue = new Queue(`${queueNamePrefix}-worker`, { connection: { host, port, db } });
  // A post-close 'error' is otherwise unhandled and bun:test attributes it to the next test.
  queue.on("error", () => {});
  const failedLines = () => errors.filter((entry) => entry.msg === "job failed");

  try {
    await run({ runner, queue, failures, errors, failedLines });
  } finally {
    await runner.stop();
    await queue.close();
    await purgeRawRedisKeys(testRedis.redisUrl, `bull:${queueNamePrefix}-worker:*`);
  }
}

describe("pre-run job failures", () => {
  test.each([
    ["a queued job with an unknown name", "prerununknown", "", undefined],
    [
      "a perTenant wrapper for an unknown job",
      "prerunwrap",
      "_perTenant:",
      async () => ["t1" as TenantId],
    ],
  ])("%s fails once, final, with Unknown job", async (_title, feature, wrapper, tenants) => {
    const missingName = `${feature}:job:missing`;
    const queuedName = `${wrapper}${missingName}`;
    await withRunner(
      feature,
      { name: "known", trigger: manual, handler: noop },
      async ({ runner, queue, failures, failedLines }) => {
        await runner.start();
        await queue.add(queuedName, {});
        await waitFor(() => expect(failures).toHaveLength(1));
        expect(failures[0]).toEqual({ jobName: queuedName, error: `Unknown job: ${missingName}` });
        await waitFor(() => expect(failedLines()).toHaveLength(1));
        expect(failedLines()[0]?.data).toMatchObject({ job: queuedName, attempt: 1, final: true });
      },
      { getActiveTenantIds: tenants },
    );
  });

  test("a perTenant job without a tenant resolver fails with the resolver hint", async () => {
    await withRunner(
      "prerunnoresolver",
      { name: "fanout", trigger: manual, perTenant: true, handler: noop },
      async ({ runner, failures }) => {
        await runner.start();
        await runner.dispatch("prerunnoresolver:job:fanout", {});
        await waitFor(() => expect(failures).toHaveLength(1));
        expect(failures[0]?.error).toContain("requires either options.getActiveTenantIds");
      },
    );
  });

  test("a throwing onJobStart does not leave the sequential lock behind", async () => {
    let starts = 0;
    let handlerRuns = 0;
    await withRunner(
      "prerunlock",
      {
        name: "seq",
        trigger: manual,
        runOnBoot: true,
        retries: 0,
        concurrency: "sequential",
        handler: async () => {
          handlerRuns += 1;
        },
      },
      async ({ runner, failures, failedLines }) => {
        await runner.start();
        await waitFor(() => expect(starts).toBe(1));
        expect(handlerRuns).toBe(0);
        await waitFor(() => expect(failures).toHaveLength(1));
        expect(failures[0]).toEqual({
          jobName: "prerunlock:job:seq",
          error: "run log unreachable",
        });
        await waitFor(() => expect(failedLines()).toHaveLength(1));
        await runner.dispatch("prerunlock:job:seq", {});
        await waitFor(() => expect(handlerRuns).toBe(1));
      },
      {
        onJobStart: () => {
          starts += 1;
          if (starts === 1) throw new Error("run log unreachable");
        },
      },
    );
  });

  test("a throwing onJobFailed hook does not replace the original pre-run error", async () => {
    let hookCalls = 0;
    await withRunner(
      "prerunhook",
      { name: "boot", trigger: manual, runOnBoot: true, retries: 0, handler: noop },
      async ({ runner, queue, errors }) => {
        await runner.start();
        await waitFor(() => expect(hookCalls).toBe(1));
        await waitFor(async () => expect(await queue.getFailedCount()).toBe(1));
        const [failed] = await queue.getFailed();
        expect(failed?.failedReason).toBe("run log unreachable");
        expect(errors.some((entry) => entry.msg === "job failed")).toBe(true);
      },
      {
        onJobStart: () => {
          throw new Error("run log unreachable");
        },
        onJobFailed: () => {
          hookCalls += 1;
          throw new Error("failure sink unreachable");
        },
      },
    );
  });

  test("a perTenant wrapper that spent its budget via _priorAttempts is reported final", async () => {
    await withRunner(
      "prerunprior",
      { name: "fanout", trigger: manual, perTenant: true, retries: 1, handler: noop },
      async ({ runner, queue, failures, failedLines }) => {
        await runner.start();
        await queue.add("_perTenant:prerunprior:job:fanout", { _priorAttempts: 1 });
        await waitFor(() => expect(failures).toHaveLength(1));
        await waitFor(() => expect(failedLines()).toHaveLength(1));
        expect(failedLines()[0]?.data).toMatchObject({ attempt: 2, final: true });
      },
    );
  });
});
