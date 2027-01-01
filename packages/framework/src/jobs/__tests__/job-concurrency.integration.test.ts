// Which dispatches of one job run together, wait or are dropped. Handlers wait at a hold point, so
// the order never depends on how fast a machine is.

import { describe, expect, test } from "bun:test";
import { createBarrier, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { Worker } from "bullmq";
import * as z from "zod";
import { defineFeature, type JobDefinition } from "../../engine/index.ts";
import { createDistributedLock } from "../../pipeline/distributed-lock.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { parseRedisOpts } from "../job-redis-connection.ts";
import { queueNameFor } from "../job-runner-schedulers.ts";
import { countPendingJobs, isOverPerTenantLimit } from "../job-runner-scope.ts";
import { STANDBY_JOB_ID_PREFIX } from "../job-runner-types.ts";
import {
  createRunLog,
  jobFeature,
  jobRunnerStage,
  sequentialLockPrefix,
  waitForLockLosers,
} from "./job-runner-stage.ts";

const stage = jobRunnerStage();
const JOB = "mode:job:work";
const SKIPPED = "skipped:max-per-tenant";

// Every run waits at `gate`; `peak` is the most runs one tenant had at the same time.
function heldHandler(gate: { wait: () => Promise<void> }) {
  const log = createRunLog();
  const running = new Map<string, number>();
  const peak = new Map<string, number>();
  const handler: JobDefinition["handler"] = async (payload, ctx) => {
    const { tenantId } = ctx.systemUser;
    const now = (running.get(tenantId) ?? 0) + 1;
    running.set(tenantId, now);
    peak.set(tenantId, Math.max(peak.get(tenantId) ?? 0, now));
    await log.handler(payload, ctx);
    await gate.wait();
    running.set(tenantId, (running.get(tenantId) ?? 1) - 1);
  };
  return { ...log, handler, peak, numbers: () => log.runs.map(({ payload }) => payload["n"]) };
}

async function startHeld(definition: Partial<JobDefinition>) {
  const gate = stage.holdPoint();
  const held = heldHandler(gate);
  const feature = jobFeature("mode", { work: { ...definition, handler: held.handler } });
  return { gate, held, run: await stage.startRunner(feature) };
}

describe("parallel, skip, debounce, replace", () => {
  test("parallel runs all dispatches at the same time", async () => {
    const allThree = createBarrier({ expected: 3 });
    const handler = async () => {
      await allThree.arrive();
    };
    const feature = jobFeature("mode", { work: { concurrency: "parallel", handler } });
    const run = await stage.startRunner(feature);
    for (const n of [1, 2, 3]) await run.dispatch(JOB, { n });
    await run.drained();
    expect(run.completions).toHaveLength(3);
  });

  test("skip drops every dispatch while one runs, and none after it", async () => {
    const { gate, held, run } = await startHeld({ concurrency: "skip" });
    await run.dispatch(JOB, { n: 1 });
    await gate.reached;
    for (const n of [2, 3, 4, 5, 6]) expect(await run.dispatch(JOB, { n })).toBe("skipped");
    gate.release();
    await run.drained();
    expect(await run.dispatch(JOB, { n: 7 })).not.toBe("skipped");
    await run.drained();
    expect(held.numbers()).toEqual([1, 7]);
  });

  test("debounce runs the dispatches within its window once", async () => {
    const debounced = { concurrency: "debounce", debounceMs: 10_000 } as const;
    const run = await stage.startRunner(jobFeature("mode", { work: debounced }));
    for (const n of [1, 2, 3, 4, 5]) await run.dispatch(JOB, { n });
    await run.drained();
    expect(run.completions).toHaveLength(1);
  });

  test("replace keeps only the latest waiting dispatch", async () => {
    // Enqueuer-only, so every dispatch stays waiting.
    const replacing = jobFeature("mode", { work: { concurrency: "replace" } });
    const run = await stage.startRunner(replacing, { consumerLane: undefined });
    const ids: string[] = [];
    for (const n of [1, 2, 3]) ids.push(await run.dispatch(JOB, { n }));
    expect(new Set([...ids, "skipped"]).size).toBe(4);
    const waiting = await run.queue.getWaiting();
    expect(waiting.map(({ id, data }) => [id, data.n])).toEqual([[ids[2], 3]]);
  });
});

describe("sequential", () => {
  test("no dispatch starts while another of its job runs; the losers wait in place", async () => {
    const { gate, held, run } = await startHeld({ concurrency: "sequential" });
    const first = await run.dispatch(JOB, { n: 1 });
    await gate.reached;
    const losers = [await run.dispatch(JOB, { n: 2 }), await run.dispatch(JOB, { n: 3 })];
    await waitForLockLosers(run, losers);
    expect(held.numbers()).toEqual([1]);
    gate.release();
    await run.drained();
    // Sorted: "sequential" is mutual exclusion, not a FIFO queue.
    expect(held.numbers().sort()).toEqual([1, 2, 3]);
    expect([...held.peak.values()]).toEqual([1]);
    // No job per lock retry: the three dispatched ids are all there ever were.
    expect(run.starts.map(({ jobId }) => jobId).sort()).toEqual([first, ...losers].sort());
    const counts = await run.queue.getJobCounts("completed", "waiting", "delayed", "active");
    expect(counts).toMatchObject({ completed: 3, waiting: 0, delayed: 0, active: 0 });
  });

  test("runners with another queueNamePrefix do not share the lock", async () => {
    const sequential = jobFeature("mode", { work: { concurrency: "sequential" } });
    const blocked = await stage.startRunner(sequential);
    const free = await stage.startRunner(sequential);
    const release = await stage.holdSequentialLock(blocked.queueNamePrefix, JOB);
    await waitForLockLosers(blocked, [await blocked.dispatch(JOB)]);

    await free.dispatch(JOB);
    await free.drained();
    expect([blocked.starts.length, free.completions.length]).toEqual([0, 1]);

    await release();
    await blocked.drained();
    expect([blocked.completions.length, free.completions.length]).toEqual([1, 1]);
  });

  test("a throwing handler releases the lock", async () => {
    const handler = async () => {
      throw new Error("sequential boom");
    };
    const failing = { concurrency: "sequential", retries: 0, handler } as const;
    const run = await stage.startRunner(jobFeature("mode", { work: failing }));
    const redis = stage.openRedis();
    for (const errors of [["sequential boom"], ["sequential boom", "sequential boom"]]) {
      await run.dispatch(JOB);
      await run.drained();
      expect(run.errors()).toEqual(errors);
      expect(await redis.exists(`${sequentialLockPrefix(run.queueNamePrefix)}${JOB}`)).toBe(0);
    }
  });

  // A worker whose token expired and was reclaimed must not delete the new owner's lock.
  // Tested at the lock layer; racing a TTL inside the job-runner isn't reliable.
  test("the lock release is value-matched", async () => {
    const redis = stage.openRedis();
    const prefix = sequentialLockPrefix(stage.queuePrefix());
    const lock = createDistributedLock(redis, prefix);
    const token = await lock.acquire("contract-key", { ttlSeconds: 10 });
    expect(token).not.toBeNull();
    await redis.set(`${prefix}contract-key`, "different-token", "EX", 10);
    expect(await lock.release("contract-key", token ?? "")).toBe(false);
    expect(await redis.get(`${prefix}contract-key`)).toBe("different-token");
  });
});

describe("maxPerTenant with onLimit skip", () => {
  test("drops the dispatch over the cap, not another tenant's, until a run ends", async () => {
    const { gate, held, run } = await startHeld({ maxPerTenant: 2 });
    const dispatchFor = (tenant: string, n: number) => run.dispatch(JOB, { n, _tenantId: tenant });
    expect(await dispatchFor("tenant-a", 1)).not.toBe(SKIPPED);
    expect(await dispatchFor("tenant-a", 2)).not.toBe(SKIPPED);
    expect(await dispatchFor("tenant-a", 3)).toBe(SKIPPED);
    expect(await dispatchFor("tenant-b", 4)).not.toBe(SKIPPED);
    gate.release();
    await run.drained();
    expect(await dispatchFor("tenant-a", 5)).not.toBe(SKIPPED);
    await run.drained();
    expect(held.numbers().sort()).toEqual([1, 2, 4, 5]);
  });

  test("a dispatch without _tenantId is not capped", async () => {
    const { gate, held, run } = await startHeld({ maxPerTenant: 2 });
    for (const n of [1, 2, 3, 4]) expect(await run.dispatch(JOB, { n })).not.toBe(SKIPPED);
    gate.release();
    await run.drained();
    expect(held.numbers().sort()).toEqual([1, 2, 3, 4]);
  });

  test("simultaneous dispatches from an api and a worker runner fill exactly the cap", async () => {
    const gate = stage.holdPoint();
    const feature = jobFeature("mode", { work: { maxPerTenant: 2, handler: gate.wait } });
    const worker = await stage.startRunner(feature);
    const { queueNamePrefix } = worker;
    const api = await stage.startRunner(feature, { queueNamePrefix, consumerLane: "api" });
    const dispatches = Array.from({ length: 12 }, (_, n) =>
      (n % 2 === 0 ? worker : api).dispatch(JOB, { n, _tenantId: "tenant-burst" }),
    );
    const ids = await Promise.all(dispatches);
    expect(ids.filter((id) => id !== SKIPPED)).toHaveLength(2);
  });

  test("caps event-triggered runs the same way", async () => {
    const gate = stage.holdPoint();
    const held = heldHandler(gate);
    const feature = defineFeature("mode", (r) => {
      r.defineEvent("capped", z.object({ n: z.number() }), { piiFields: "none" });
      const trigger = { on: "mode:event:capped" };
      r.job({ name: "work", trigger, maxPerTenant: 2, handler: held.handler });
    });
    const run = await stage.startRunner(feature);
    const emitFor = (tenantId: string, n: number) =>
      run.handleEvent("mode:event:capped", { n }, { ...TestUsers.admin, tenantId });
    for (const n of [1, 2, 3]) await emitFor("tenant-a", n);
    // Handled last and must run: a wrongly enqueued third would be drained with it.
    await emitFor("tenant-b", 4);
    gate.release();
    await run.drained();
    expect(held.numbers().sort()).toEqual([1, 2, 4]);
  });
});

describe("maxPerTenant with onLimit defer", () => {
  test("delays the excess of a busy tenant without an attempt, a failure or a loss", async () => {
    const maxPerTenant = { limit: 2, onLimit: "defer", deferMs: 50 } as const;
    const { gate, held, run } = await startHeld({ maxPerTenant, retries: 0 });
    const ids: string[] = [];
    for (const tenant of ["busy", "busy", "busy", "busy", "other"]) {
      ids.push(await run.dispatch(JOB, { _tenantId: tenant }));
    }
    expect(ids.filter((id) => id.startsWith("skipped"))).toEqual([]);

    // The other tenant runs although the busy one came first and holds both of its slots.
    await waitFor(() => expect(held.tenants()).toEqual(["busy", "busy", "other"]));
    expect(await run.countPendingJobs()).toBe(5);

    gate.release();
    await run.drained();
    expect(held.tenants()).toEqual(["busy", "busy", "busy", "busy", "other"]);
    expect(held.peak.get("busy")).toBe(2);
    expect(run.failures).toEqual([]);
    // One run record per job: a deferred pickup leaves no run behind.
    expect(run.starts.map(({ jobId }) => jobId).sort()).toEqual([...ids].sort());
    const completed = await run.queue.getJobs(["completed"]);
    expect(completed.map(({ attemptsMade }) => attemptsMade)).toEqual([1, 1, 1, 1, 1]);
  });

  test("a delayed standby job is not pending work, any other delayed job is", async () => {
    const prefix = stage.queuePrefix();
    const queues = { api: stage.openQueue(prefix, "api"), worker: stage.openQueue(prefix) };
    await queues.worker.add(JOB, {}, { jobId: `${STANDBY_JOB_ID_PREFIX}wake`, delay: 60_000 });
    await queues.worker.add(JOB, {}, { jobId: "retry-later", delay: 60_000 });
    expect(await countPendingJobs(queues)).toBe(1);
  });

  // Activation order deliberately runs against id order: the job with the larger id
  // string becomes active first, as with event ids of different digit counts.
  test("only jobs activated earlier count, whatever their ids and timestamps", async () => {
    const prefix = stage.queuePrefix();
    const queues = { api: stage.openQueue(prefix, "api"), worker: stage.openQueue(prefix) };
    const connection = parseRedisOpts(stage.redisUrl());
    const manualWorker = new Worker(queueNameFor(prefix, "worker"), null, { connection });
    manualWorker.on("error", () => {});
    stage.onTestEnd(() => manualWorker.close());

    const activationOrder = ["event.parse.24", "event.parse.16", "event.parse.100"];
    for (const jobId of activationOrder) {
      await queues.worker.add(JOB, { _tenantId: "tenant-order" }, { jobId });
    }
    const activated: string[] = [];
    for (const _ of activationOrder) {
      const job = await manualWorker.getNextJob("defer-order-token", { block: false });
      activated.push(job?.id ?? "none");
    }
    expect(activated).toEqual(activationOrder);

    const defersAt = (limit: number) =>
      Promise.all(
        activated.map((jobId) =>
          isOverPerTenantLimit({ queues }, JOB, "tenant-order", limit, {
            activatedBefore: { jobId },
          }),
        ),
      );
    expect(await defersAt(1)).toEqual([false, true, true]);
    expect(await defersAt(2)).toEqual([false, false, true]);
  });
});
