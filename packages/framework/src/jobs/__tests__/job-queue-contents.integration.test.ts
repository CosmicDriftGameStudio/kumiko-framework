// What stays in the lane queues: finished jobs until their age, parked jobs until a discard, and
// the depth gauge that counts them.

import { describe, expect, setSystemTime, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { type Queue, Worker } from "bullmq";
import * as z from "zod";
import { defineFeature } from "../../engine/index.ts";
import type { JobRunIn } from "../../engine/types/index.ts";
import { createPrometheusMeter } from "../../observability/index.ts";
import { registerStandardMetrics } from "../../observability/standard-metrics.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { discardQueuedJobs } from "../discard-queued-jobs.ts";
import { startQueueDepthPolling } from "../job-queue-depth.ts";
import { parseRedisOpts } from "../job-redis-connection.ts";
import { bootJobIdForJobName } from "../job-runner.ts";
import { queueNameFor } from "../job-runner-schedulers.ts";
import { everySecond, jobFeature, jobRunnerStage, manual } from "./job-runner-stage.ts";

const stage = jobRunnerStage();

// moveToFinished sweeps a queue's WHOLE completed or failed set by age, and only when a later job
// finishes into that set.
describe("jobRetention", () => {
  const jobRetention = { completedAgeSec: 600, failedAgeSec: 600 };

  // BullMQ stamps finishedOn and the sweep cutoff with this process's Date.now().
  async function secondsLater<T>(seconds: number, run: () => Promise<T>): Promise<T> {
    setSystemTime(new Date(Date.now() + seconds * 1000));
    try {
      return await run();
    } finally {
      setSystemTime();
    }
  }
  const presentOf = async (queue: Queue, ids: string[]) => {
    const jobs = await Promise.all(ids.map((id) => queue.getJob(id)));
    return jobs.flatMap((job) => job?.id ?? []);
  };

  test("completed jobs of every enqueue path go once they are past their age", async () => {
    const feature = defineFeature("keep", (r) => {
      const happened = r.defineEvent("happened", z.object({}), { piiFields: "none" });
      const handler = async () => {};
      r.job({ name: "tick", trigger: manual, handler });
      r.job({ name: "on-event", trigger: { on: happened.name }, handler });
      r.job({ name: "fanout", trigger: manual, perTenant: true, handler });
      r.job({ name: "cron", trigger: everySecond, handler });
      r.job({ name: "sweeper", trigger: manual, handler });
    });
    const run = await stage.startRunner(feature, {
      jobRetention,
      getActiveTenantIds: async () => [testTenantId(751), testTenantId(752)],
    });
    await run.dispatch("keep:job:tick");
    await run.handleEvent("keep:event:happened", {});
    const wrapperId = await run.dispatch("keep:job:fanout");
    const everyPath = ["cron", "fanout", "fanout", "on-event", "tick"];
    const firstOfEachPath = () => {
      const cronRuns = run.completions.filter(({ name }) => name === "keep:job:cron");
      return run.completions.filter((done) => !cronRuns.includes(done) || done === cronRuns[0]);
    };
    await waitFor(() => {
      const names = firstOfEachPath().map(({ name }) => name.replace("keep:job:", ""));
      expect(names.sort()).toEqual(everyPath);
    });
    const ids = [wrapperId, ...firstOfEachPath().map(({ jobId }) => jobId)];
    const sweepWithLaterJob = async () => {
      const id = await run.dispatch("keep:job:sweeper");
      await waitFor(async () => expect(await run.queue.getJobState(id)).toBe("completed"));
      return id;
    };
    const justBefore = await secondsLater(540, sweepWithLaterJob);
    expect(await presentOf(run.queue, ids)).toEqual(ids);
    await secondsLater(660, sweepWithLaterJob);
    expect(await presentOf(run.queue, [...ids, justBefore])).toEqual([justBefore]);
  });

  test("failed jobs go once a later failure finishes past their age", async () => {
    const handler = async () => {
      throw new Error("always fails");
    };
    const run = await stage.startRunner(jobFeature("keep", { boom: { handler } }), {
      jobRetention,
    });
    const failOnce = async () => {
      const id = await run.dispatch("keep:job:boom");
      await waitFor(async () => expect(await run.queue.getJobState(id)).toBe("failed"));
      return id;
    };
    const first = await failOnce();
    const justBefore = await secondsLater(540, failOnce);
    expect(await presentOf(run.queue, [first])).toEqual([first]);
    await secondsLater(660, failOnce);
    expect(await presentOf(run.queue, [first, justBefore])).toEqual([justBefore]);
  });

  test("the runOnBoot marker outlives the swept job and still dedupes a restart", async () => {
    const queueNamePrefix = stage.queuePrefix();
    const start = () =>
      stage.startRunner(jobFeature("keep", { boot: { runOnBoot: true }, tick: {} }), {
        jobRetention,
        queueNamePrefix,
      });
    const bootJobId = bootJobIdForJobName("keep:job:boot");
    const first = await start();
    await first.drained();
    await secondsLater(660, async () => {
      await first.dispatch("keep:job:tick");
      await first.drained();
    });
    expect(first.completions.map(({ name }) => name)).toEqual(["keep:job:boot", "keep:job:tick"]);
    // Without the sweep the old fixed-job-id dedupe would pass this test too.
    expect(await first.queue.getJob(bootJobId)).toBeUndefined();
    await first.stop();

    const second = await start();
    const client = await second.queue.client;
    const markerKey = second.queue.toKey("kumiko-boot-enqueued");
    expect(await client.hexists(markerKey, bootJobId)).toBe(1);
    expect(await second.queue.getJob(bootJobId)).toBeUndefined();
    await second.dispatch("keep:job:tick");
    await second.drained();
    expect(second.completions.map(({ name }) => name)).toEqual(["keep:job:tick"]);
  });

  // A swept child id would let a retried wrapper enqueue the same tenant again.
  test("a perTenant job may not retry longer than its jobs are kept, others may", async () => {
    const retrying = { retries: 2, backoff: { type: "fixed", delayMs: 1000 } } as const;
    const options = { jobRetention: { completedAgeSec: 1, failedAgeSec: 1 } };
    const featureOf = (perTenant: boolean) =>
      jobFeature("keep", { risky: { ...retrying, perTenant } });
    expect(() => stage.makeRunner(featureOf(true), options)).toThrow(/retry window/);
    const run = await stage.startRunner(featureOf(false), options);
    await run.dispatch("keep:job:risky");
    await run.drained();
    expect(run.events).toEqual(["start", "complete"]);
  });

  const ages = ["completedAgeSec", "failedAgeSec"] as const;
  test.each(ages.flatMap((field) => [0, 1.5, Number.NaN].map((age) => [field, age] as const)))(
    "%s = %p is rejected",
    (field, age) => {
      const start = () =>
        stage.makeRunner(jobFeature("keep", {}), { jobRetention: { [field]: age } });
      expect(start).toThrow(`jobRetention.${field} must be a positive integer`);
    },
  );
});

describe("discardQueuedJobs", () => {
  const PARKED = { delay: 60_000 };

  function openLanes() {
    const queueNamePrefix = stage.queuePrefix();
    const redisUrl = stage.redisUrl();
    return {
      api: stage.openQueue(queueNamePrefix, "api"),
      worker: stage.openQueue(queueNamePrefix),
      discard: () => discardQueuedJobs({ redisUrl, queueNamePrefix }),
      consume(lane: JobRunIn, run: () => Promise<void>) {
        const connection = parseRedisOpts(redisUrl);
        const consumer = new Worker(queueNameFor(queueNamePrefix, lane), run, { connection });
        consumer.on("error", () => {});
        stage.onTestEnd(() => consumer.close());
      },
    };
  }

  test("drops delayed and waiting jobs without a worker and keeps the cron scheduler", async () => {
    const { worker: queue, discard } = openLanes();
    await queue.add("parked", {}, PARKED);
    await queue.add("waiting", {});
    await queue.upsertJobScheduler("scheduler-keep", { pattern: "0 * * * *" }, { name: "cron" });
    expect([await queue.getDelayedCount(), await queue.getWaitingCount()]).toEqual([2, 1]);
    await discard();
    expect(await queue.getWaitingCount()).toBe(0);
    expect((await queue.getJobSchedulers()).map(({ key }) => key)).toEqual(["scheduler-keep"]);
    const nextRuns = await queue.getDelayed();
    expect(nextRuns.map(({ repeatJobKey }) => repeatJobKey)).toStrictEqual(["scheduler-keep"]);
  });

  test("drops a job that a running job of the other lane parks after the first pass", async () => {
    const { api, worker, discard, consume } = openLanes();
    const running = stage.holdPoint();
    let parkedLate = false;
    consume("api", async () => {
      await running.wait();
      await worker.add("parked-late", {}, PARKED);
      parkedLate = true;
    });
    await worker.add("parked-early", {}, PARKED);
    await api.add("running", {});
    await running.reached;

    const discarded = discard();
    // The early job is gone once the first pass went through the worker lane.
    await waitFor(async () => expect(await worker.getDelayedCount()).toBe(0));
    running.release();
    await discarded;
    expect([parkedLate, await worker.getDelayedCount()]).toEqual([true, 0]);
  });

  test("waits for a job that a worker job hands to the api lane after the first pass", async () => {
    const { api, worker, discard, consume } = openLanes();
    const workerRun = stage.holdPoint();
    const apiRun = stage.holdPoint();
    let parkedLate = false;
    consume("worker", async () => {
      await workerRun.wait();
      // A drain may remove the job before the api worker takes it; add it until one is taken.
      for (;;) {
        const job = await api.add("handoff", {});
        await waitFor(async () => expect(await job.getState()).not.toBe("waiting"));
        if ((await job.getState()) !== "unknown") break;
      }
      await apiRun.reached;
    });
    consume("api", async () => {
      await apiRun.wait();
      await worker.add("parked-late", {}, PARKED);
      parkedLate = true;
    });
    await worker.add("parked-early", {}, PARKED);
    await worker.add("running", {});
    await workerRun.reached;

    const discarded = discard();
    await waitFor(async () => expect(await worker.getDelayedCount()).toBe(0));
    workerRun.release();
    await apiRun.reached;
    await waitFor(async () => expect(await worker.getActiveCount()).toBe(0));
    apiRun.release();
    await discarded;
    expect(parkedLate).toBe(true);
    expect([await worker.getDelayedCount(), await api.getDelayedCount()]).toEqual([0, 0]);
  });
});

describe("kumiko_job_queue_depth", () => {
  function openGauge() {
    const meter = createPrometheusMeter();
    registerStandardMetrics(meter);
    const slots = () => meter.snapshot().get("kumiko_job_queue_depth")?.slots ?? [];
    return { meter, slots };
  }
  const depth = (state: string, value: number) =>
    expect.objectContaining({ labels: { lane: "worker", state }, value });

  test("a consuming runner has counted its lane once start() returns", async () => {
    const { meter, slots } = openGauge();
    const run = stage.makeRunner(jobFeature("depth", { noop: {} }), { context: { meter } });
    await run.queue.add("depth:job:noop", {}, { delay: 60_000 });
    await run.start();
    expect(slots()).toContainEqual(depth("waiting", 0));
    expect(slots()).toContainEqual(depth("delayed", 1));
  });

  test("an enqueuer-only runner never counts", async () => {
    const { meter, slots } = openGauge();
    const options = { context: { meter }, consumerLane: undefined };
    await stage.startRunner(jobFeature("depth", { noop: {} }), options);
    expect(slots()).toEqual([]);
  });

  test("a waiting job with a priority counts under state prioritized", async () => {
    const { meter, slots } = openGauge();
    const queue = stage.openQueue(stage.queuePrefix());
    await queue.add("noop", {}, { priority: 5 });
    clearInterval(await startQueueDepthPolling(queue, "worker", meter));
    expect(slots()).toContainEqual(depth("prioritized", 1));
  });
});
