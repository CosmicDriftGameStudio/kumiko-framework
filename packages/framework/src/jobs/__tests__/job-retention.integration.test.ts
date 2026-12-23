// BullMQ's moveToFinished lua sweeps a queue's WHOLE
// completed/failed zset whenever any job finishes with keepJobs set, not
// just the finishing job, and only lazily (on a later finish into the same
// set). These tests exercise the real sweep against a real Redis, on every
// enqueue path, plus the runOnBoot marker and the perTenant invariant that
// keeps the sweep from breaking wrapper-retry child dedup.

import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { Queue } from "bullmq";
import * as z from "zod";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import type { FeatureDefinition, TenantId } from "../../engine/types/index.ts";
import { bootJobIdForJobName, createJobRunner, type JobRunnerOptions } from "../job-runner.ts";
import { purgeRawRedisKeys } from "./purge-raw-redis-keys.ts";

// BullMQ stamps finishedOn and the age-sweep cutoff with this process's
// Date.now(), so moving the clock past jobRetention ages earlier jobs
// without waiting out the real second.
async function pastRetentionAge<T>(run: () => Promise<T>): Promise<T> {
  setSystemTime(new Date(Date.now() + 2000));
  try {
    return await run();
  } finally {
    setSystemTime();
  }
}

let testRedis: TestRedis;
let redisUrl: string;

beforeAll(async () => {
  testRedis = await createTestRedis();
  redisUrl = `redis://${testRedis.redis.options.host}:${testRedis.redis.options.port}/${testRedis.redis.options.db}`;
});

afterAll(async () => {
  await testRedis.cleanup();
});

const manual = { manual: true } as const;
const ONE_SECOND = { completedAgeSec: 1, failedAgeSec: 1 };

function uniquePrefix(tag: string): string {
  return testRunQueueNamePrefix(`kumiko-test-retention-${tag}`);
}

async function purgeQueueKeys(queueNamePrefix: string): Promise<void> {
  await purgeRawRedisKeys(redisUrl, `bull:${queueNamePrefix}-worker:*`);
  await purgeRawRedisKeys(redisUrl, `bull:${queueNamePrefix}-api:*`);
}

function rawWorkerQueue(queueNamePrefix: string): Queue {
  const { host, port } = testRedis.redis.options;
  const queue = new Queue(`${queueNamePrefix}-worker`, { connection: { host, port } });
  // A post-close 'error' is otherwise unhandled and bun:test attributes it to the next test.
  queue.on("error", () => {});
  return queue;
}

function runnerFor(
  feature: FeatureDefinition,
  queueNamePrefix: string,
  options: Partial<JobRunnerOptions> = {},
) {
  return createJobRunner({
    registry: createRegistry([feature]),
    context: {},
    redisUrl,
    consumerLane: "worker",
    queueNamePrefix,
    jobRetention: ONE_SECOND,
    ...options,
  });
}

describe("bounded job retention", () => {
  test("completed jobs from every enqueue path are swept once a later job completes", async () => {
    const queueNamePrefix = uniquePrefix("completed");
    const tenants = ["ret-a", "ret-b"] as TenantId[];
    const completed: Array<{ name: string; jobId: string }> = [];
    const feature = defineFeature("retention", (r) => {
      const someEvent = r.defineEvent("some-event", z.object({}), { piiFields: "none" });
      const noop = async () => {};
      r.job({ name: "tick", trigger: manual, handler: noop });
      r.job({ name: "onEvent", trigger: { on: someEvent.name }, handler: noop });
      r.job({ name: "fanout", trigger: manual, perTenant: true, handler: noop });
      r.job({ name: "cronJob", trigger: { cron: "* * * * * *" }, handler: noop });
      r.job({ name: "sweeper", trigger: manual, handler: noop });
    });
    const runner = runnerFor(feature, queueNamePrefix, {
      getActiveTenantIds: async () => tenants,
      onJobComplete: (name, jobId) => {
        completed.push({ name, jobId });
      },
    });
    const completedOf = (job: string) => completed.filter((c) => c.name === `retention:job:${job}`);

    const rawQueue = rawWorkerQueue(queueNamePrefix);
    try {
      await runner.start();
      const tickId = await runner.dispatch("retention:job:tick");
      await runner.handleEvent("retention:event:some-event", {});
      const wrapperId = await runner.dispatch("retention:job:fanout");

      await waitFor(() => {
        expect(completed.some((c) => c.jobId === tickId)).toBe(true);
        expect(completedOf("on-event").length).toBeGreaterThan(0);
        expect(completedOf("fanout").length).toBe(2);
        expect(completedOf("cron-job").length).toBeGreaterThan(0);
      });

      const cronId = completedOf("cron-job")[0]?.jobId;
      const eventId = completedOf("on-event")[0]?.jobId;
      const childIds = completedOf("fanout").map((c) => c.jobId);

      await pastRetentionAge(async () => {
        await runner.dispatch("retention:job:sweeper");
        await waitFor(() => {
          expect(completedOf("sweeper").length).toBeGreaterThan(0);
        });
      });

      const idsToCheck = [tickId, wrapperId, eventId, cronId, ...childIds].filter(
        (id): id is string => id !== undefined,
      );
      for (const id of idsToCheck) {
        await waitFor(async () => {
          expect(await rawQueue.getJob(id)).toBeUndefined();
        });
      }
    } finally {
      await rawQueue.close();
      await runner.stop();
      await purgeQueueKeys(queueNamePrefix);
    }
  });

  test("failed jobs are swept after the age once a later failure completes", async () => {
    const queueNamePrefix = uniquePrefix("failed");
    const failedIds: string[] = [];
    const feature = defineFeature("retentionfail", (r) => {
      r.job({
        name: "boom",
        trigger: manual,
        handler: async () => {
          throw new Error("always fails");
        },
      });
    });
    const runner = runnerFor(feature, queueNamePrefix, {
      onJobFailed: (_name, jobId) => {
        failedIds.push(jobId);
      },
    });
    const failOnce = async () => {
      const id = await runner.dispatch("retentionfail:job:boom");
      await waitFor(() => {
        expect(failedIds).toContain(id);
      });
      return id;
    };

    const rawQueue = rawWorkerQueue(queueNamePrefix);
    try {
      await runner.start();
      const firstId = await failOnce();
      await pastRetentionAge(failOnce);

      await waitFor(async () => {
        expect(await rawQueue.getJob(firstId)).toBeUndefined();
      });
    } finally {
      await rawQueue.close();
      await runner.stop();
      await purgeQueueKeys(queueNamePrefix);
    }
  });

  test("runOnBoot marker survives the retention sweep and still dedupes across restarts", async () => {
    const queueNamePrefix = uniquePrefix("boot");
    let bootRuns = 0;
    let tickRuns = 0;
    const feature = defineFeature("retentionboot", (r) => {
      r.job({
        name: "boot",
        trigger: manual,
        runOnBoot: true,
        handler: async () => {
          bootRuns += 1;
        },
      });
      r.job({
        name: "tick",
        trigger: manual,
        handler: async () => {
          tickRuns += 1;
        },
      });
    });
    const runner1 = runnerFor(feature, queueNamePrefix);
    const rawQueue = rawWorkerQueue(queueNamePrefix);
    const bootJobId = bootJobIdForJobName("retentionboot:job:boot");
    try {
      await runner1.start();
      await waitFor(() => {
        expect(bootRuns).toBe(1);
      });

      await pastRetentionAge(async () => {
        await runner1.dispatch("retentionboot:job:tick");
        await waitFor(() => {
          expect(tickRuns).toBe(1);
        });
      });

      // Proves the sweep actually ran; without it the test (and the regression it
      // guards) would pass on the old fixed-job-id dedup too.
      await waitFor(async () => {
        expect(await rawQueue.getJob(bootJobId)).toBeUndefined();
      });

      await runner1.stop();

      const runner2 = runnerFor(feature, queueNamePrefix);
      try {
        await runner2.start();
        // The sweep removed the job hash, so a re-add on boot would recreate it
        // immediately; the marker alone is what suppresses it.
        expect(await rawQueue.getJob(bootJobId)).toBeUndefined();
        const rawClient = await rawQueue.client;
        expect(await rawClient.hexists(rawQueue.toKey("kumiko-boot-enqueued"), bootJobId)).toBe(1);
        expect(await runner2.countPendingJobs()).toBe(0);
        expect(bootRuns).toBe(1);
      } finally {
        await runner2.stop();
      }
    } finally {
      await rawQueue.close();
      await purgeQueueKeys(queueNamePrefix);
    }
  });

  const retrying = { retries: 2, backoff: { type: "fixed", delayMs: 1000 } } as const;
  const riskyFeature = (featureName: string, perTenant: boolean) =>
    defineFeature(featureName, (r) => {
      r.job({ name: "risky", trigger: manual, perTenant, ...retrying, handler: async () => {} });
    });

  test("createJobRunner throws for a perTenant job whose retries outlast retention", () => {
    const feature = riskyFeature("retentioninvariant", true);
    expect(() => runnerFor(feature, uniquePrefix("invariant"))).toThrow(/retry window/);
  });

  test("createJobRunner does not throw for a non-perTenant job with the same retries", async () => {
    const queueNamePrefix = uniquePrefix("nonpertenant");
    let ran = false;
    const runner = runnerFor(riskyFeature("retentionnonpertenant", false), queueNamePrefix, {
      onJobComplete: () => {
        ran = true;
      },
    });
    try {
      await runner.start();
      await runner.dispatch("retentionnonpertenant:job:risky");
      await waitFor(() => {
        expect(ran).toBe(true);
      });
    } finally {
      await runner.stop();
      await purgeQueueKeys(queueNamePrefix);
    }
  });

  test.each([
    ["completedAgeSec", 0],
    ["completedAgeSec", 1.5],
    ["completedAgeSec", Number.NaN],
    ["failedAgeSec", 0],
    ["failedAgeSec", 1.5],
    ["failedAgeSec", Number.NaN],
  ] as const)("createJobRunner throws for jobRetention.%s = %p", (field, value) => {
    const feature = defineFeature("retentionbadvalue", (r) => {
      r.job({ name: "noop", trigger: manual, handler: async () => {} });
    });
    expect(() =>
      runnerFor(feature, uniquePrefix("badvalue"), { jobRetention: { [field]: value } }),
    ).toThrow(new RegExp(`jobRetention\\.${field} must be a positive integer`));
  });
});
