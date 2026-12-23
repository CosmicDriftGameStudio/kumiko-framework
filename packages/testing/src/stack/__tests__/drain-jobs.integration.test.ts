// stack.drainJobs() waits deterministically for every in-flight
// job AND its follow-up event-consumer / job-trigger cascade — replaces
// `waitFor` polling on a specific job's side effect.

import { afterEach, describe, expect, test } from "bun:test";
import { defineFeature, emitEvent, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { DEFAULT_EVENT_DISPATCHER_BATCH_SIZE } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import * as z from "zod";
import { createJobFailureTracker, drainJobs } from "../drain-jobs.ts";
import { setupTestStack, type TestStack } from "../test-stack.ts";

const chainResults: Array<{ value: string }> = [];

// Job A → write handler that appends an r.defineEvent event → the async
// job-trigger event-consumer → Job B. Exercises exactly the gap drainJobs
// exists for: a job-completion that only cascades into a follow-up job via
// the event-dispatcher, not the synchronous write-handler dispatch path.
const chainFeature = defineFeature("draintestchain", (r) => {
  const relayed = r.defineEvent("relayed", z.object({ value: z.string() }), {
    piiFields: "none",
  });

  const started = r.defineEvent("started", z.object({ value: z.string() }), { piiFields: "none" });

  r.writeHandler({
    name: "start",
    schema: z.object({ value: z.string() }),
    handler: async (event, ctx) => {
      await emitEvent(ctx, started, {
        aggregateId: crypto.randomUUID(),
        expectedVersion: 0,
        aggregateType: "draintestchain",
        payload: { value: event.payload.value },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });

  r.writeHandler({
    name: "emit-relayed",
    schema: z.object({ value: z.string() }),
    handler: async (event, ctx) => {
      await ctx.events.unsafeAppend({
        aggregateId: crypto.randomUUID(),
        expectedVersion: 0,
        aggregateType: "draintestchain",
        type: relayed.name,
        payload: { value: event.payload.value },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: [SYSTEM_ROLE] },
  });

  const filler = r.defineEvent("filler", z.object({ index: z.number() }), {
    piiFields: "none",
  });

  r.writeHandler({
    name: "emit-backlog",
    schema: z.object({ value: z.string(), fillerCount: z.number() }),
    handler: async (event, ctx) => {
      for (let index = 0; index < event.payload.fillerCount; index++) {
        await ctx.events.unsafeAppend({
          aggregateId: crypto.randomUUID(),
          expectedVersion: 0,
          aggregateType: "draintestchain",
          type: filler.name,
          payload: { index },
        });
      }
      await ctx.events.unsafeAppend({
        aggregateId: crypto.randomUUID(),
        expectedVersion: 0,
        aggregateType: "draintestchain",
        type: relayed.name,
        payload: { value: event.payload.value },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });

  r.job({
    name: "job-a",
    trigger: { on: "draintestchain:event:started" },
    retries: 0,
    handler: async (payload, ctx) => {
      await ctx.dispatch.write("draintestchain:write:emit-relayed", { value: payload["value"] });
    },
  });

  r.job({
    name: "job-b",
    trigger: { on: relayed.name },
    retries: 0,
    handler: async (payload) => {
      chainResults.push({ value: payload["value"] as string }); // @cast-boundary test-fixture
    },
  });
});

const alwaysFailsRuns: string[] = [];
const retrySucceedsAttempts: number[] = [];

const failureFeature = defineFeature("draintestfailure", (r) => {
  r.job({
    name: "always-fails",
    trigger: { manual: true },
    retries: 0,
    handler: async () => {
      alwaysFailsRuns.push("ran");
      throw new Error("job-c always fails");
    },
  });

  r.job({
    name: "retry-succeeds",
    trigger: { manual: true },
    retries: 1,
    backoff: { type: "fixed", delayMs: 10 },
    handler: async () => {
      retrySucceedsAttempts.push(Date.now());
      if (retrySucceedsAttempts.length === 1) throw new Error("first attempt fails on purpose");
    },
  });
});

// No tenant feature mounted, so the fan-out wrapper cannot resolve tenants and
// throws before the job's own run starts.
const fanOutFeature = defineFeature("draintestfanout", (r) => {
  r.job({
    name: "fan-out",
    trigger: { manual: true },
    perTenant: true,
    retries: 0,
    handler: async () => {},
  });
});

let stack: TestStack | undefined;

afterEach(async () => {
  if (stack) await stack.cleanup();
  stack = undefined;
});

describe("stack.drainJobs() waits for a job's async event-trigger cascade", () => {
  test("job A → event → job B settles before drainJobs() resolves", async () => {
    chainResults.length = 0;
    stack = await setupTestStack({
      features: [chainFeature],
      jobs: { consumerLane: "worker" },
    });

    await stack.http.writeOk("draintestchain:write:start", { value: "hi" }, TestUsers.admin);
    await stack.drainJobs();

    expect(chainResults).toEqual([{ value: "hi" }]);
  });

  test("a huge event-dispatcher poll interval doesn't stop drainJobs() from driving the cascade itself", async () => {
    chainResults.length = 0;
    stack = await setupTestStack({
      features: [chainFeature],
      jobs: { consumerLane: "worker" },
    });
    // stop() tears down both the poll timer AND the LISTEN/NOTIFY
    // subscription (idempotent — cleanup()'s own stop() later is a no-op).
    // runOnce() still works afterward (event-dispatcher.ts's own contract),
    // so this leaves drainJobs() as the ONLY thing that can advance the
    // job-trigger consumer past job A's emitted event — without this, the
    // always-on pgClient wake-up races the assertion regardless of
    // eventDispatcherPollIntervalMs.
    await stack.eventDispatcher?.stop();

    await stack.http.writeOk("draintestchain:write:start", { value: "race" }, TestUsers.admin);
    await stack.drainJobs();

    expect(chainResults).toEqual([{ value: "race" }]);
  });
});

describe("stack.drainJobs() under row-level security", () => {
  // The event high-water mark is read across tenants. Read through the enforced
  // pool it was 0, so every consumer counted as caught up and the drain stopped
  // after two dispatcher batches.
  test("a backlog longer than two dispatcher batches is drained before drainJobs() resolves", async () => {
    chainResults.length = 0;
    stack = await setupTestStack({
      features: [chainFeature],
      jobs: { consumerLane: "worker" },
      rowLevelSecurity: "on",
    });
    await stack.eventDispatcher?.stop();

    await stack.http.writeOk(
      "draintestchain:write:emit-backlog",
      { value: "behind-the-backlog", fillerCount: 2 * DEFAULT_EVENT_DISPATCHER_BATCH_SIZE + 50 },
      TestUsers.admin,
    );
    await stack.drainJobs();

    expect(chainResults).toEqual([{ value: "behind-the-backlog" }]);
  });
});

describe("stack.drainJobs() surfaces final job failures", () => {
  test("a job that always throws rejects drainJobs() with its name and error", async () => {
    alwaysFailsRuns.length = 0;
    stack = await setupTestStack({
      features: [failureFeature],
      jobs: { consumerLane: "worker" },
    });

    await stack.jobRunner?.dispatch("draintestfailure:job:always-fails");

    await expect(stack.drainJobs()).rejects.toThrow(
      /draintestfailure:job:always-fails.*job-c always fails/s,
    );

    // The tracker is cleared after a rejection — a later drainJobs() call
    // (e.g. the next test's setup) must not still see this failure.
    await expect(stack.drainJobs()).resolves.toBeUndefined();
  });

  test("a drain-side error keeps the collected job failures in the message", async () => {
    stack = await setupTestStack({
      features: [failureFeature],
      jobs: { consumerLane: "worker" },
    });
    const { jobRunner } = stack;
    if (!jobRunner) throw new Error("expected a job runner");
    const tracker = createJobFailureTracker();
    tracker.onJobFailed("draintestfailure:job:always-fails", "job-1", "job-c always fails");
    const brokenRunner = Object.assign(Object.create(jobRunner), {
      countPendingJobs: async () => {
        throw new Error("consumer dead");
      },
    });

    await expect(drainJobs({ db: stack.db, jobRunner: brokenRunner }, tracker)).rejects.toThrow(
      /consumer dead.*draintestfailure:job:always-fails: job-c always fails/s,
    );
    expect(tracker.failures.size).toBe(0);
  });

  test("a drain that never goes idle rejects at its deadline and names the pending count", async () => {
    stack = await setupTestStack({
      features: [failureFeature],
      jobs: { consumerLane: "worker" },
    });
    const { jobRunner } = stack;
    if (!jobRunner) throw new Error("expected a job runner");
    const stuckRunner = Object.assign(Object.create(jobRunner), {
      countPendingJobs: async () => 3,
    });

    await expect(
      drainJobs({ db: stack.db, jobRunner: stuckRunner }, createJobFailureTracker(), {
        timeoutMs: 100,
      }),
    ).rejects.toThrow(/not drained after 100ms.*pending jobs: 3/s);
  });

  test("a perTenant fan-out that cannot resolve tenants rejects drainJobs() instead of passing green", async () => {
    stack = await setupTestStack({
      features: [fanOutFeature],
      jobs: { consumerLane: "worker" },
    });

    await stack.jobRunner?.dispatch("draintestfanout:job:fan-out");

    await expect(stack.drainJobs()).rejects.toThrow(/requires either options.getActiveTenantIds/);
  });

  test("a job with retries:1 that fails once then succeeds resolves drainJobs()", async () => {
    retrySucceedsAttempts.length = 0;
    stack = await setupTestStack({
      features: [failureFeature],
      jobs: { consumerLane: "worker" },
    });

    await stack.jobRunner?.dispatch("draintestfailure:job:retry-succeeds");

    await expect(stack.drainJobs()).resolves.toBeUndefined();
    expect(retrySucceedsAttempts).toHaveLength(2);
  });
});

const poisonedFeature = defineFeature("draintestpoison", (r) => {
  const poisoned = r.defineEvent("poisoned", z.object({ value: z.string() }), {
    piiFields: "none",
  });

  r.writeHandler({
    name: "poison",
    schema: z.object({ value: z.string() }),
    handler: async (event, ctx) => {
      await emitEvent(ctx, poisoned, {
        aggregateId: crypto.randomUUID(),
        expectedVersion: 0,
        aggregateType: "draintestpoison",
        payload: { value: event.payload.value },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });

  r.multiStreamProjection({
    name: "always-rejects",
    apply: {
      [poisoned.name]: async () => {
        throw new Error("projection rejects every event");
      },
    },
  });

  r.job({ name: "idle", trigger: { manual: true }, handler: async () => {} });
});

describe("stack.drainJobs() reports broken consumers", () => {
  test("a consumer that died rejects with its name and last error", async () => {
    stack = await setupTestStack({
      features: [poisonedFeature],
      jobs: { consumerLane: "worker" },
    });

    await stack.http.writeOk("draintestpoison:write:poison", { value: "x" }, TestUsers.admin);

    await expect(stack.drainJobs()).rejects.toThrow(
      /consumer "draintestpoison:projection:always-rejects" is dead.*projection rejects every event/s,
    );
  });

  test("a consumer without a state row rejects as not registered", async () => {
    stack = await setupTestStack({
      features: [failureFeature],
      jobs: { consumerLane: "worker" },
    });
    const { jobRunner, eventDispatcher } = stack;
    if (!jobRunner || !eventDispatcher) throw new Error("expected a job runner and a dispatcher");
    const unknownConsumer = Object.assign(Object.create(eventDispatcher), {
      consumers: [{ name: "draintest:consumer:unknown" }],
      runOnce: async () => {},
    });

    await expect(
      drainJobs(
        { db: stack.db, jobRunner, eventDispatcher: unknownConsumer },
        createJobFailureTracker(),
      ),
    ).rejects.toThrow(/consumer "draintest:consumer:unknown" not registered/);
  });
});

describe("stack.drainJobs() without a jobRunner", () => {
  test("rejects with a clear message when the stack has no `jobs` opt-in", async () => {
    stack = await setupTestStack({ features: [chainFeature] });

    await expect(stack.drainJobs()).rejects.toThrow(/jobRunner is undefined/);
  });
});
