import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  buildEnvConfigOverrides,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import { createFileProviderInMemoryFeature } from "@cosmicdrift/kumiko-bundled-features/file-provider-inmemory";
import {
  defineFeature,
  emitEvent,
  FILE_STORAGE_PROVIDER_ENV,
  SYSTEM_ROLE,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import type { JobRunner } from "@cosmicdrift/kumiko-framework/jobs";
import { DEFAULT_EVENT_DISPATCHER_BATCH_SIZE } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Redis } from "ioredis";
import * as z from "zod";
import { createTestEnvelopeCipher, runJob, waitFor } from "../../helpers/index.ts";
import { setupTestStackForSuite } from "../../helpers/test-stack-for-suite.ts";
import { createJobFailureTracker, drainJobs } from "../drain-jobs.ts";
import { testRunQueueNamePrefix } from "../test-run.ts";
import { setupTestStack } from "../test-stack.ts";

const RECORD_JOB = "stackjobs:job:record";

/** What the jobs of the running test left behind. */
const recorded: unknown[] = [];
beforeEach(() => {
  recorded.length = 0;
});

const stackJobsFeature = defineFeature("stackjobs", (r) => {
  const value = z.object({ value: z.string() });
  const started = r.defineEvent("started", value, { piiFields: "none" });
  const relayed = r.defineEvent("relayed", value, { piiFields: "none" });
  const filler = r.defineEvent("filler", z.object({ index: z.number() }), { piiFields: "none" });
  const newAggregate = () => ({
    aggregateId: crypto.randomUUID(),
    expectedVersion: 0,
    aggregateType: "stackjobs",
  });

  r.job({
    name: "record",
    trigger: { manual: true },
    runIn: "worker",
    handler: async (payload) => {
      recorded.push(payload["value"]);
    },
  });
  r.writeHandler({
    name: "dispatch-record",
    schema: value,
    access: { roles: ["Admin"] },
    handler: async (event, ctx) => {
      // Not a typed HandlerContext field: apps reach it through the open context, as here.
      const jobRunner = ctx.services.jobRunner as
        | { dispatch: (name: string, payload: Record<string, unknown>) => Promise<string> }
        | undefined;
      if (!jobRunner) return writeFailure(new InternalError({ message: "no jobRunner on ctx" }));
      await jobRunner.dispatch(RECORD_JOB, event.payload);
      return { isSuccess: true, data: {} };
    },
  });

  // start → event → job-a → relay → event → job-b: a job that leads to another one only through
  // the event dispatcher.
  r.writeHandler({
    name: "start",
    schema: value,
    access: { roles: ["Admin"] },
    handler: async (event, ctx) => {
      await emitEvent(ctx, started, { ...newAggregate(), payload: event.payload });
      return { isSuccess: true, data: {} };
    },
  });
  r.job({
    name: "job-a",
    trigger: { on: started.name },
    retries: 0,
    handler: async (payload, ctx) => {
      await ctx.dispatch.write("stackjobs:write:relay", {
        value: payload["value"],
        fillerCount: 0,
      });
    },
  });
  r.writeHandler({
    name: "relay",
    schema: value.extend({ fillerCount: z.number() }),
    access: { roles: [SYSTEM_ROLE, "Admin"] },
    handler: async (event, ctx) => {
      for (let index = 0; index < event.payload.fillerCount; index++) {
        await emitEvent(ctx, filler, { ...newAggregate(), payload: { index } });
      }
      await emitEvent(ctx, relayed, {
        ...newAggregate(),
        payload: { value: event.payload.value },
      });
      return { isSuccess: true, data: {} };
    },
  });
  r.job({
    name: "job-b",
    trigger: { on: relayed.name },
    retries: 0,
    handler: async (payload) => {
      recorded.push(payload["value"]);
    },
  });

  r.job({
    name: "always-fails",
    trigger: { manual: true },
    retries: 0,
    handler: async () => {
      throw new Error("this job always fails");
    },
  });
  r.job({
    name: "second-attempt-succeeds",
    trigger: { manual: true },
    retries: 1,
    backoff: { type: "fixed", delayMs: 10 },
    handler: async () => {
      recorded.push("attempt");
      if (recorded.length === 1) throw new Error("first attempt fails on purpose");
    },
  });
  // No tenant feature is mounted: the fan-out fails before a run of the job itself starts.
  r.job({
    name: "fan-out",
    trigger: { manual: true },
    perTenant: true,
    retries: 0,
    handler: async () => {},
  });

  r.job({
    name: "look-at-context",
    trigger: { manual: true },
    runIn: "worker",
    handler: async (_payload, { obs, services }) => {
      recorded.push({
        metricsFor: obs.metricsFor !== undefined,
        searchAdapter: services.searchAdapter !== undefined,
        effectiveFeatures: services.effectiveFeatures !== undefined,
      });
    },
  });
  r.job({
    name: "store-a-file",
    trigger: { manual: true },
    runIn: "worker",
    handler: async (_payload, { services, systemUser }) => {
      if (!services.files) throw new Error("no ctx.services.files");
      const file = services.files.ref(`${systemUser.tenantId}/job-roundtrip.txt`);
      await file.write(new TextEncoder().encode("stored by the job"), "text/plain");
      recorded.push(new TextDecoder().decode(await file.read()));
    },
  });
});

describe("a stack with jobs", () => {
  const features = [
    createConfigFeature(),
    createFileFoundationFeature(),
    createFileProviderInMemoryFeature(),
    stackJobsFeature,
  ];
  const stack = setupTestStackForSuite(() => ({
    features,
    jobs: { consumerLane: "worker" },
    effectiveFeatures: () => new Set(features.map(({ name }) => name)),
    // No `files` option: the provider comes from the mounted plugin, selected over config.
    extraContext: ({ registry }) => {
      const configResolver = createConfigResolver({
        cipher: createTestEnvelopeCipher(randomBytes(32).toString("base64")),
        appOverrides: new Map(
          buildEnvConfigOverrides(registry, { [FILE_STORAGE_PROVIDER_ENV]: "inmemory" }),
        ),
      });
      return {
        configResolver,
        configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
      };
    },
  }));

  test("a write handler starts a job through ctx.services.jobRunner", async () => {
    await stack.http.writeOk("stackjobs:write:dispatch-record", { value: "hi" }, TestUsers.admin);
    await stack.drainJobs();
    expect(recorded).toEqual(["hi"]);
  });

  test("a job gets the request path context, without effectiveFeatures as in prod", async () => {
    await runJob(stack, "stackjobs:job:look-at-context");
    expect(recorded).toEqual([{ metricsFor: true, searchAdapter: true, effectiveFeatures: false }]);
  });

  test("a job reaches the mounted file provider through ctx.services.files", async () => {
    await runJob(stack, "stackjobs:job:store-a-file");
    expect(recorded).toEqual(["stored by the job"]);
  });

  describe("drainJobs()", () => {
    test("waits for the job that another job triggers through an event", async () => {
      await stack.http.writeOk("stackjobs:write:start", { value: "hi" }, TestUsers.admin);
      await stack.drainJobs();
      expect(recorded).toEqual(["hi"]);
    });

    // Neither timer nor LISTEN/NOTIFY runs here: only drainJobs() itself moves the events on.
    describe("while the event dispatcher is stopped", () => {
      beforeAll(() => stack.eventDispatcher?.stop());
      afterAll(() => stack.eventDispatcher?.start());

      test("moves the events between the jobs on itself", async () => {
        await stack.http.writeOk("stackjobs:write:start", { value: "alone" }, TestUsers.admin);
        await stack.drainJobs();
        expect(recorded).toEqual(["alone"]);
      });

      // Read through the enforced pool the newest event number was 0: every consumer counted as
      // caught up and the drain ended after two batches.
      test("works off a backlog of more than two dispatcher batches", async () => {
        const fillerCount = 2 * DEFAULT_EVENT_DISPATCHER_BATCH_SIZE + 50;
        const backlog = { value: "behind-the-backlog", fillerCount };
        await stack.http.writeOk("stackjobs:write:relay", backlog, TestUsers.admin);
        await stack.drainJobs();
        expect(recorded).toEqual(["behind-the-backlog"]);
      });
    });

    test("rejects once with the name and error of a failed job", async () => {
      await expect(runJob(stack, "stackjobs:job:always-fails")).rejects.toThrow(
        /stackjobs:job:always-fails.*this job always fails/s,
      );
      await expect(stack.drainJobs()).resolves.toBeUndefined();
    });

    test("rejects when a perTenant job cannot find out the tenants", async () => {
      await expect(runJob(stack, "stackjobs:job:fan-out")).rejects.toThrow(
        /requires either options.getActiveTenantIds/,
      );
    });

    test("resolves when a retry succeeds", async () => {
      await runJob(stack, "stackjobs:job:second-attempt-succeeds");
      expect(recorded).toEqual(["attempt", "attempt"]);
    });

    const runnerCounting = (countPendingJobs: () => Promise<number>): JobRunner =>
      Object.assign(Object.create(stack.jobRunner ?? null), { countPendingJobs });

    test("an error of the drain itself keeps the job failures collected so far", async () => {
      const tracker = createJobFailureTracker();
      tracker.onJobFailed("stackjobs:job:always-fails", "job-1", "this job always fails");
      const jobRunner = runnerCounting(async () => {
        throw new Error("consumer dead");
      });
      await expect(drainJobs({ db: stack.db, jobRunner }, tracker)).rejects.toThrow(
        /consumer dead.*stackjobs:job:always-fails: this job always fails/s,
      );
      expect(tracker.failures.size).toBe(0);
    });

    test("gives up at its deadline and says how many jobs are pending", async () => {
      const jobRunner = runnerCounting(async () => 3);
      await expect(
        drainJobs({ db: stack.db, jobRunner }, createJobFailureTracker(), { timeoutMs: 100 }),
      ).rejects.toThrow(/not drained after 100ms.*pending jobs: 3/s);
    });
  });
});

// On a stack of its own: a dead consumer stays dead.
describe("drainJobs() and the event consumers", () => {
  const stack = setupTestStackForSuite(() => ({
    features: [
      defineFeature("poisoned", (r) => {
        const happened = r.defineEvent("happened", z.object({}), { piiFields: "none" });
        r.writeHandler({
          name: "poison",
          schema: z.object({}),
          access: { roles: ["Admin"] },
          handler: async (_event, ctx) => {
            await emitEvent(ctx, happened, {
              aggregateId: crypto.randomUUID(),
              expectedVersion: 0,
              aggregateType: "poisoned",
              payload: {},
            });
            return { isSuccess: true as const, data: {} };
          },
        });
        r.multiStreamProjection({
          name: "always-rejects",
          apply: {
            [happened.name]: async () => {
              throw new Error("projection rejects every event");
            },
          },
        });
        r.job({ name: "idle", trigger: { manual: true }, handler: async () => {} });
      }),
    ],
    jobs: { consumerLane: "worker" },
  }));

  test("a consumer without a state row rejects as not registered", async () => {
    const { db, jobRunner, eventDispatcher } = stack;
    if (!jobRunner || !eventDispatcher) throw new Error("expected a job runner and a dispatcher");
    const unknownConsumer = Object.assign(Object.create(eventDispatcher), {
      consumers: [{ name: "poisoned:consumer:unknown" }],
      runOnce: async () => {},
    });
    await expect(
      drainJobs({ db, jobRunner, eventDispatcher: unknownConsumer }, createJobFailureTracker()),
    ).rejects.toThrow(/consumer "poisoned:consumer:unknown" not registered/);
  });

  test("a consumer that died rejects with its name and last error", async () => {
    await stack.http.writeOk("poisoned:write:poison", {}, TestUsers.admin);
    await expect(stack.drainJobs()).rejects.toThrow(
      /consumer "poisoned:projection:always-rejects" is dead.*projection rejects every event/s,
    );
  });
});

test("without the jobs option handlers see no runner and drainJobs() says so", async () => {
  const stack = await setupTestStack({ features: [stackJobsFeature] });
  try {
    expect(stack.jobRunner).toBeUndefined();
    const refusal = await stack.http.writeErr(
      "stackjobs:write:dispatch-record",
      { value: "hi" },
      TestUsers.admin,
    );
    expect(refusal.code).toBe("internal_error");
    await expect(stack.drainJobs()).rejects.toThrow(/jobRunner is undefined/);
  } finally {
    await stack.cleanup();
  }
});

// The first stack consumes only the api lane: its job can only run on the second one, and only if
// both read the same queue.
test.each([
  { queues: "their own queues", queueNamePrefix: undefined, ran: ["worker-stack"] },
  {
    queues: "one queue under a shared queueNamePrefix",
    queueNamePrefix: testRunQueueNamePrefix("stackjobs-shared"),
    ran: ["api-stack", "worker-stack"],
  },
])("two parallel stacks read $queues", async ({ queueNamePrefix, ran }) => {
  const stackConsuming = (consumerLane: "api" | "worker") =>
    setupTestStack({
      features: [stackJobsFeature],
      jobs: { consumerLane, ...(queueNamePrefix && { queueNamePrefix }) },
    });
  const [apiStack, workerStack] = await Promise.all([
    stackConsuming("api"),
    stackConsuming("worker"),
  ]);
  try {
    await apiStack.jobRunner?.dispatch(RECORD_JOB, { value: "api-stack" });
    await runJob(workerStack, RECORD_JOB, { value: "worker-stack" });
    expect(recorded.toSorted()).toEqual([...ran]);
  } finally {
    await apiStack.cleanup();
    await workerStack.cleanup();
  }
});

describe("cleanup() of a stack with jobs", () => {
  // ioredis switches a connection to "monitoring" one microtask after MONITOR's OK. Command lines
  // arriving in the same TCP read as the OK meet an empty command queue and are emitted as
  // "Command queue state error" (redis.monitor() rejects on it). They predate the observation
  // window, so only that startup race is dropped; any later error stays unhandled and fails.
  async function openMonitor(redisUrl: string): Promise<Redis> {
    const monitor = new Redis(redisUrl, { monitor: true });
    await new Promise<void>((resolve, reject) => {
      const onStartupError = (error: Error): void => {
        if (error.message.startsWith("Command queue state error")) return;
        monitor.off("error", onStartupError);
        monitor.disconnect();
        reject(error);
      };
      monitor.on("error", onStartupError);
      monitor.once("monitoring", () => {
        monitor.off("error", onStartupError);
        resolve();
      });
    });
    return monitor;
  }

  test("removes its queues without a SCAN; foreign keys and its namespace stay", async () => {
    const stack = await setupTestStack({
      features: [stackJobsFeature],
      jobs: { consumerLane: "worker" },
    });
    const { redisUrl, keyPrefix } = stack.redis;
    const queuePrefix = `bull:${keyPrefix.split(":").filter(Boolean).join("-")}`;
    const keptKeys = [
      `foreign-${generateId()}:key`,
      `bull:foreign-${generateId()}-api:meta`,
      `${keyPrefix}namespace-key`,
    ];
    const raw = new Redis(redisUrl);
    const queueKeys = async (): Promise<string[]> => {
      const found: string[] = [];
      for await (const keys of raw.scanStream({ match: `${queuePrefix}-*`, count: 500 })) {
        found.push(...keys);
      }
      return found;
    };
    let monitor: Redis | undefined;
    try {
      await Promise.all(keptKeys.map((key) => raw.set(key, "1")));
      await runJob(stack, RECORD_JOB, { value: "before-cleanup" });
      expect(recorded).toEqual(["before-cleanup"]);
      expect((await queueKeys()).length).toBeGreaterThan(0);

      // MONITOR sees every command the server runs; only this stack's own key patterns count, so
      // SCANs of parallel tests stay out.
      monitor = await openMonitor(redisUrl);
      const ownScans: string[][] = [];
      const doneMarker = `cleanup-done-${generateId()}`;
      let doneSeen = false;
      monitor.on("monitor", (_time: string, args: string[]) => {
        if (args.includes(doneMarker)) doneSeen = true;
        const isOwn = args.some((arg) => arg.startsWith(keyPrefix) || arg.startsWith(queuePrefix));
        if (args[0]?.toLowerCase() === "scan" && isOwn) ownScans.push(args);
      });
      await stack.cleanup();
      await raw.echo(doneMarker);
      await waitFor(() => {
        expect(doneSeen).toBe(true);
      });

      expect(ownScans).toEqual([]);
      expect(await raw.exists(...keptKeys)).toBe(keptKeys.length);
      expect(await queueKeys()).toEqual([]);
    } finally {
      monitor?.disconnect();
      await stack.cleanup();
      await raw.del(...keptKeys);
      raw.disconnect();
    }
  });
});

test("a runOnBoot job can already write through ctx.dispatch during setup", async () => {
  let runnerStarted = false;
  const bootWriteSettled = Promise.withResolvers<void>();
  const bootDispatchFeature = defineFeature("bootdispatch", (r) => {
    r.writeHandler({
      name: "mark",
      schema: z.object({}),
      access: { roles: [SYSTEM_ROLE] },
      handler: async () => ({ isSuccess: true, data: {} }),
    });
    r.job({
      name: "gate",
      trigger: { manual: true },
      bootGate: true,
      handler: async () => {
        runnerStarted = true;
      },
    });
    r.job({
      name: "write-on-boot",
      trigger: { manual: true },
      runOnBoot: true,
      retries: 0,
      handler: async (_payload, ctx) => {
        try {
          await ctx.dispatch.write("bootdispatch:write:mark", {});
          recorded.push("written");
        } finally {
          bootWriteSettled.resolve();
        }
      },
    });
  });

  const stack = await setupTestStack({
    features: [bootDispatchFeature],
    jobs: { consumerLane: "worker" },
    // Once the runner has started, setup is held here until the boot job ran, so the job always
    // lands in whatever window this setup step sits in instead of racing it.
    enrichAnonymousAccess: async (base) => {
      if (runnerStarted) await bootWriteSettled.promise;
      return base;
    },
  });
  try {
    await stack.drainJobs();
    expect(recorded).toEqual(["written"]);
  } finally {
    await stack.cleanup();
  }
});
