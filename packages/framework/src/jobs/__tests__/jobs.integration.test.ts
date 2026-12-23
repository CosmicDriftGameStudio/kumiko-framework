import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sleep, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import type {
  ConfigAccessor,
  ConfigAccessorFactory,
  JobDefinition,
} from "@cosmicdrift/kumiko-types/config";
import type { NotifyFactory } from "@cosmicdrift/kumiko-types/handlers";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import * as z from "zod";
import { requestContext } from "../../api/request-context.ts";
import { unscopedRunnerOf } from "../../db/row-level-security-scope.ts";
import { tenantDbRunner } from "../../db/tenant-db-runner.ts";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import type { AppContext, TenantId } from "../../engine/types/index.ts";

import { SYSTEM_TENANT_ID } from "../../engine/types/index.ts";
import { createInMemoryFileProvider } from "../../files/in-memory-provider.ts";
import { RedisKeys } from "../../pipeline/redis-keys.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  bootJobIdForJobName,
  createJobRunner,
  type JobLogEntry,
  type JobMeta,
  type JobRunner,
  type JobRunnerOptions,
} from "../job-runner.ts";
import { purgeRawRedisKeys } from "./purge-raw-redis-keys.ts";
import { createReleaseGate } from "./release-gate.ts";
import { waitForNoPendingJobs } from "./wait-for-no-pending-jobs.ts";

// --- Shared state ---

let testRedis: TestRedis;
let redisUrl: string;

const ONLY_TENANT_ID: TenantId = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
const OTHER_ACTIVE_TENANT_ID: TenantId = "0c9e8d7f-6a5b-4c3d-9e2f-1a0b9c8d7e6f";

// @cast-boundary test fixture: TenantId is a branded string.
const tenantIds = (...ids: string[]) => ids as TenantId[];

const perTenantJobs = createReleaseGate();
const skipJobGate = createReleaseGate();

// Track which jobs ran and when
type Run = { name: string; payload: Record<string, unknown>; timestamp: number };
const jobLog: Run[] = [];
const logRun = (name: string, payload: Record<string, unknown>) => {
  jobLog.push({ name, payload, timestamp: Date.now() });
};
const runsOf = (name: string) => jobLog.filter((e) => e.name === name);
const logged = (name: string) => async (payload: Record<string, unknown>) => {
  logRun(name, payload);
};
const loggedWithTenant =
  (name: string): JobDefinition["handler"] =>
  async (payload, ctx) => {
    logRun(name, { ...payload, ranFor: String(ctx.systemUser.tenantId) });
  };

const waitForRuns = (name: string, count: number, options?: Parameters<typeof waitFor>[1]) =>
  waitFor(() => {
    expect(runsOf(name)).toHaveLength(count);
  }, options);
const waitForSomeRun = (name: string, options?: Parameters<typeof waitFor>[1]) =>
  waitFor(() => {
    expect(runsOf(name).length).toBeGreaterThanOrEqual(1);
  }, options);

// Counts eventRetrySucceeds' own attempts: it throws once, so a real retry must
// have happened for the count to ever reach 2.
let eventRetryAttemptCount = 0;

// --- Feature with test jobs ---

const manual = { manual: true } as const;
const everySecond = { cron: "* * * * * *" } as const;

const testFeature = defineFeature("test", (r) => {
  r.job({ name: "bootSync", trigger: manual, runOnBoot: true, handler: logged("boot-sync") });
  r.job({ name: "scheduled", trigger: everySecond, handler: logged("scheduled") });
  r.job({ name: "manualReport", trigger: manual, handler: logged("manual-report") });
  r.job({
    name: "skipJob",
    trigger: manual,
    concurrency: "skip",
    handler: async (payload) => {
      logRun("skip-job", payload);
      await skipJobGate.wait();
    },
  });
  r.job({
    name: "parallelJob",
    trigger: manual,
    concurrency: "parallel",
    handler: logged("parallel-job"),
  });
  r.job({
    name: "replaceJob",
    trigger: manual,
    concurrency: "replace",
    handler: logged("replace-job"),
  });
  r.job({
    name: "debounceJob",
    trigger: manual,
    concurrency: "debounce",
    debounceMs: 300,
    handler: logged("debounce-job"),
  });
  // The sleep sets the gap the sequential assertions measure; if you tweak it,
  // bump the timestamp deltas there to match.
  r.job({
    name: "sequentialJob",
    trigger: manual,
    concurrency: "sequential",
    handler: async (payload) => {
      logRun("sequential-job", payload);
      await sleep(300);
    },
  });
  // Throws, to assert the lock is released in the finally-path. retries=0 so
  // the failure doesn't replay and pollute the log.
  r.job({
    name: "sequentialFailJob",
    trigger: manual,
    concurrency: "sequential",
    retries: 0,
    handler: async (payload) => {
      logRun("sequential-fail-job", payload);
      throw new Error("sequential boom");
    },
  });
  // The handlers block on the gate so the dispatcher counts active and waiting
  // jobs regardless of CI speed.
  r.job({
    name: "perTenantLimited",
    trigger: manual,
    concurrency: "parallel",
    maxPerTenant: 2,
    handler: async (payload) => {
      logRun("per-tenant-limited", payload);
      await perTenantJobs.wait();
    },
  });
  r.defineEvent("capped-event", z.object({ n: z.number() }), { piiFields: "none" });
  // Event-triggered twin: exercises handleEvent's maxPerTenant guard.
  r.job({
    name: "perTenantLimitedEvent",
    trigger: { on: "test:event:capped-event" },
    concurrency: "parallel",
    maxPerTenant: 2,
    handler: async (payload) => {
      logRun("per-tenant-limited-event", payload);
      await perTenantJobs.wait();
    },
  });
  r.defineEvent("retry-event-trigger", z.object({ n: z.number() }), { piiFields: "none" });
  // handleEvent has to pass retries/backoff to the queue the same way dispatch() does.
  r.job({
    name: "eventRetrySucceeds",
    trigger: { on: "test:event:retry-event-trigger" },
    retries: 2,
    handler: async (payload) => {
      eventRetryAttemptCount += 1;
      logRun("event-retry-succeeds", payload);
      if (eventRetryAttemptCount === 1) throw new Error("fails on first attempt");
    },
  });
  r.job({
    name: "failingJob",
    trigger: manual,
    retries: 1,
    handler: async () => {
      throw new Error("intentional failure");
    },
  });
  r.job({
    name: "perTenantFanout",
    trigger: manual,
    perTenant: true,
    handler: loggedWithTenant("per-tenant-fanout"),
  });
  r.job({
    name: "perTenantWithSystem",
    trigger: manual,
    perTenant: true,
    includeSystemTenant: true,
    handler: loggedWithTenant("per-tenant-with-system"),
  });
  r.job({
    name: "perTenantOnlyOne",
    trigger: manual,
    perTenant: true,
    onlyTenants: [ONLY_TENANT_ID],
    handler: loggedWithTenant("per-tenant-only-one"),
  });
  // Records the requestContext it sees, so tests can assert the correlationId
  // made it through BullMQ into the worker.
  r.job({
    name: "correlationProbe",
    trigger: manual,
    handler: async (payload) => {
      const seen = requestContext.get();
      logRun("correlation-probe", {
        ...payload,
        observedCorrelationId: seen?.correlationId ?? null,
        observedRequestId: seen?.requestId ?? null,
      });
    },
  });
  // Covers createJobLogger's info/warn/error/debug/child one-liners.
  r.job({
    name: "logProbe",
    trigger: manual,
    handler: async (payload, ctx) => {
      expect(ctx.obs.log).toBeDefined();
      const log = ctx.obs.log!;
      log.info("log-probe-info", { n: payload["n"] });
      log.warn("log-probe-warn");
      log.error("log-probe-error", { ok: false });
      log.debug("log-probe-debug");
      log.child({ probe: true }).info("log-probe-child");
      logRun("log-probe", payload);
    },
  });
  // Regression guard: ctx.services.files was never materialized for jobs.
  r.job({
    name: "filesProbe",
    trigger: manual,
    handler: async (payload, ctx) => {
      const content = await ctx.services.files!.ref(payload["key"] as string).read();
      logRun("files-probe", { text: new TextDecoder().decode(content) });
    },
  });
  // Regression guard: ctx.notify/ctx.config stayed undefined for every job.
  r.job({
    name: "notifyProbe",
    trigger: manual,
    handler: async (payload, ctx) => {
      await ctx.notify!("test-notification", { to: payload["toUserId"] as string });
      logRun("notify-probe", payload);
    },
  });
  r.job({
    name: "configProbe",
    trigger: manual,
    handler: async (_payload, ctx) => {
      const value = await ctx.config!("test:config:probe-key");
      logRun("config-probe", { value });
    },
  });
  // ctx.dispatch.write throws until attachDispatcher() has run; no runner here calls it.
  r.job({
    name: "writeProbe",
    trigger: manual,
    retries: 0,
    handler: async (_payload, ctx) => {
      await ctx.dispatch.write("test:write:probe", {});
    },
  });
});

beforeAll(async () => {
  testRedis = await createTestRedis();
  redisUrl = `redis://${testRedis.redis.options.host}:${testRedis.redis.options.port}/${testRedis.redis.options.db}`;
});

afterAll(async () => {
  await testRedis.cleanup();
});

beforeEach(() => {
  jobLog.length = 0;
});

function makeRunner(
  feature: ReturnType<typeof defineFeature>,
  options: Partial<JobRunnerOptions> = {},
): JobRunner {
  const context: AppContext = {};
  return createJobRunner({
    registry: createRegistry([feature]),
    context,
    redisUrl,
    consumerLane: "worker",
    // Date.now() alone collided for two tests in the same millisecond.
    queueNamePrefix: testRunQueueNamePrefix("kumiko-test"),
    ...options,
  });
}

// BullMQ keeps scheduler/repeat keys under <queueName>:*; orphaned ones would fire into a
// stopped worker. Jobs here use the default runIn, so only the worker lane is purged.
const purge = (queueNamePrefix: string) =>
  purgeRawRedisKeys(redisUrl, `bull:${queueNamePrefix}-worker:*`);

function openQueue(queueNamePrefix: string): Queue {
  const { host, port } = testRedis.redis.options;
  const queue = new Queue(`${queueNamePrefix}-worker`, { connection: { host, port } });
  // A post-close 'error' is otherwise unhandled and bun:test attributes it to the next test.
  queue.on("error", () => {});
  return queue;
}

async function withRunner(
  fn: (runner: JobRunner) => Promise<void>,
  options: Partial<JobRunnerOptions> = {},
): Promise<void> {
  const queueNamePrefix = options.queueNamePrefix ?? testRunQueueNamePrefix("kumiko-test");
  const runner = makeRunner(testFeature, { ...options, queueNamePrefix });
  try {
    await runner.start();
    await fn(runner);
  } finally {
    await runner.stop();
    await purge(queueNamePrefix);
  }
}

// --- Boot and cron ---

describe("scenario 1: boot job", () => {
  test("runOnBoot job executes when runner starts", async () => {
    await withRunner(async () => {
      await waitForSomeRun("boot-sync");
    });
  });
});

describe("scenario 2: scheduled job", () => {
  test("cron job is registered in registry", () => {
    const job = createRegistry([testFeature]).getJob("test:job:scheduled");
    expect(job?.trigger).toMatchObject({ cron: "* * * * * *" });
  });

  test("cron job fires via BullMQ scheduler", async () => {
    await withRunner(async () => {
      // The repeatable scheduler needs a second or two to register its first tick.
      await waitForSomeRun("scheduled", { delays: [2000, 3000, 5000] });
    });
  });
});

// --- Manual trigger and ctx facets ---

describe("scenario 3: manual trigger", () => {
  test("dispatch runs the job with payload", async () => {
    await withRunner(async (runner) => {
      await runner.dispatch("test:job:manual-report", { reportId: 42 });
      await waitForRuns("manual-report", 1);
      expect(runsOf("manual-report")[0]?.payload).toEqual({ reportId: 42 });
    });
  });

  test("dispatch unknown job throws", async () => {
    await withRunner(async (runner) => {
      await expect(runner.dispatch("nonexistent:job:missing")).rejects.toThrow("Unknown job");
    });
  });
});

describe("scenario 3b: ctx.files resolves through the file provider", () => {
  test("job handler can read back a file via ctx.files.ref(key)", async () => {
    const provider = createInMemoryFileProvider();
    // A tenant-less manual dispatch runs as the system tenant, whose ctx.services.files
    // only accepts keys under its own prefix.
    const key = `${SYSTEM_TENANT_ID}/probe/hello.txt`;
    await provider.write(key, new TextEncoder().encode("hello from files probe"));

    await withRunner(
      async (runner) => {
        await runner.dispatch("test:job:files-probe", { key });
        await waitForRuns("files-probe", 1);
        expect(runsOf("files-probe")[0]?.payload["text"]).toBe("hello from files probe");
      },
      { context: { _fileProviderResolver: () => Promise.resolve(provider) } },
    );
  });
});

describe("scenario 3c: ctx.notify resolves through the notify factory", () => {
  test("job handler can call ctx.notify, bound to the job's system user + tenant", async () => {
    const calls: Array<{ notifierTenantId: string; notificationType: string }> = [];
    const notifyFactory: NotifyFactory = (_user, tenantId) => async (notificationType) => {
      calls.push({ notifierTenantId: tenantId, notificationType });
      return { kind: "dispatched", deliveries: [] };
    };

    await withRunner(
      async (runner) => {
        await runner.dispatch("test:job:notify-probe", { toUserId: "u1" });
        await waitForRuns("notify-probe", 1);
        expect(calls).toHaveLength(1);
        expect(calls[0]?.notificationType).toBe("test-notification");
      },
      { context: { _notifyFactory: notifyFactory } },
    );
  });
});

describe("scenario 3d: ctx.config resolves through the config accessor factory", () => {
  test("job handler can call ctx.config and the factory receives a tenant-scoped db", async () => {
    let receivedDb: unknown;
    const configAccessorFactory: ConfigAccessorFactory = (deps) => {
      receivedDb = deps.db;
      // Stub accessor: only the string-key overload is exercised here.
      return (async () => "probe-value") as ConfigAccessor;
    };

    await withRunner(
      async (runner) => {
        await runner.dispatch("test:job:config-probe", {});
        await waitForRuns("config-probe", 1);
        expect(runsOf("config-probe")[0]?.payload["value"]).toBe("probe-value");
        expect(receivedDb).toBeDefined();
      },
      { context: { configAccessorFactory, db: {} as AppContext["db"] } },
    );
  });
});

// --- Concurrency modes ---

describe("concurrency: parallel", () => {
  test("multiple parallel jobs all run", async () => {
    await withRunner(async (runner) => {
      for (const n of [1, 2, 3]) await runner.dispatch("test:job:parallel-job", { n });
      await waitForRuns("parallel-job", 3);
    });
  });
});

describe("concurrency: skip", () => {
  test("skip mode prevents duplicate execution", async () => {
    skipJobGate.hold();
    try {
      await withRunner(async (runner) => {
        await runner.dispatch("test:job:skip-job", { n: 1 });
        await waitForRuns("skip-job", 1);
        for (let i = 0; i < 5; i++) {
          expect(await runner.dispatch("test:job:skip-job", { n: i + 2 })).toBe("skipped");
        }
        skipJobGate.release();
        await waitForNoPendingJobs(runner);
        expect(runsOf("skip-job")).toHaveLength(1);
      });
    } finally {
      skipJobGate.release();
    }
  });
});

describe("concurrency: sequential", () => {
  const retryDelays = { delays: [400, 800, 1500, 3000] };

  test("same-name dispatches run strictly one after the other", async () => {
    await withRunner(async (runner) => {
      for (const n of [1, 2, 3]) await runner.dispatch("test:job:sequential-job", { n });
      await waitForRuns("sequential-job", 3, retryDelays);

      const entries = runsOf("sequential-job").sort((a, b) => a.timestamp - b.timestamp);
      // Sleep is 300ms; without the lock the deltas collapse to single-digit milliseconds.
      const delta12 = (entries[1]?.timestamp ?? 0) - (entries[0]?.timestamp ?? 0);
      const delta23 = (entries[2]?.timestamp ?? 0) - (entries[1]?.timestamp ?? 0);
      expect(delta12).toBeGreaterThanOrEqual(250);
      expect(delta23).toBeGreaterThanOrEqual(250);
      // Not dispatch order: "sequential" is mutual exclusion, not a FIFO queue.
      expect(entries.map((e) => e.payload)).toEqual(
        expect.arrayContaining([{ n: 1 }, { n: 2 }, { n: 3 }]),
      );
    });
  });

  test("runners with distinct queueNamePrefix do not share the sequential lock", async () => {
    // Regression guard: the lock key used to omit queueNamePrefix.
    const prefixA = testRunQueueNamePrefix("kumiko-test-lockscope-a");
    const prefixB = testRunQueueNamePrefix("kumiko-test-lockscope-b");
    const runnerA = makeRunner(testFeature, { queueNamePrefix: prefixA });
    const runnerB = makeRunner(testFeature, { queueNamePrefix: prefixB });
    // Own client, no keyPrefix: testRedis.redis auto-prefixes SET/DEL and would
    // write a different key than the runner's own lock connection.
    const lockKeyA = `${RedisKeys.lock}seq:${prefixA}:worker:test:job:sequential-job`;
    const rawRedis = new Redis(redisUrl);
    rawRedis.on("error", () => {});
    const queueA = openQueue(prefixA);
    const ranN = (n: number) => runsOf("sequential-job").filter((e) => e.payload["n"] === n);
    const waitForN = (n: number) =>
      waitFor(() => {
        expect(ranN(n).length).toBeGreaterThanOrEqual(1);
      }, retryDelays);

    try {
      await rawRedis.set(lockKeyA, "held-by-test", "EX", 30, "NX");
      await runnerA.start();
      await runnerB.start();
      await runnerA.dispatch("test:job:sequential-job", { n: 100 });

      // A's job is delayed on every lock loss: picked up repeatedly, body never ran.
      await waitFor(async () => {
        const blocked = (await queueA.getDelayed()).filter(
          (job) => job.name === "test:job:sequential-job" && job.data.n === 100,
        );
        expect(blocked[0]?.attemptsStarted ?? 0).toBeGreaterThanOrEqual(2);
      }, retryDelays);
      expect(ranN(100)).toHaveLength(0);

      // B shares no lock scope with the held A-key, so it must run.
      await runnerB.dispatch("test:job:sequential-job", { n: 200 });
      await waitForN(200);
      // Releasing the held key unblocks A's own dispatch.
      await rawRedis.del(lockKeyA);
      await waitForN(100);
    } finally {
      await runnerA.stop();
      await runnerB.stop();
      await queueA.close();
      await rawRedis.del(lockKeyA);
      rawRedis.disconnect();
      await purge(prefixA);
      await purge(prefixB);
    }
  });

  test("lock is released even when the handler throws", async () => {
    await withRunner(async (runner) => {
      const delays = { delays: [200, 400, 800] };
      const waitForFailedRuns = (min: number) =>
        waitFor(() => {
          expect(runsOf("sequential-fail-job").length).toBeGreaterThanOrEqual(min);
        }, delays);

      await runner.dispatch("test:job:sequential-fail-job", { n: 1 });
      await waitForFailedRuns(1);
      // No surviving lock: the value-matched DEL ran in finally.
      await waitFor(async () => {
        expect(await testRedis.redis.keys("kumiko:lock:seq:*sequential-fail-job")).toHaveLength(0);
      });
      await runner.dispatch("test:job:sequential-fail-job", { n: 2 });
      await waitForFailedRuns(2);
    });
  });

  // A worker whose token expired and was reclaimed must not delete the new owner's lock.
  // Tested at the lock layer; racing a TTL inside the job-runner isn't reliable.
  test("lock release is value-matched: foreign tokens survive expiration races", async () => {
    const { createDistributedLock } = await import("../../pipeline/distributed-lock.ts");
    const prefix = "kumiko:lock:seq:test-vmd:";
    const lock = createDistributedLock(testRedis.redis, prefix);

    const tokenA = await lock.acquire("contract-key", { ttlSeconds: 10 });
    expect(tokenA).not.toBeNull();
    // Simulates TTL-expired-and-reclaimed without waiting 10s.
    await testRedis.redis.set(`${prefix}contract-key`, "different-token");

    expect(await lock.release("contract-key", tokenA as string)).toBe(false);
    expect(await testRedis.redis.get(`${prefix}contract-key`)).toBe("different-token");
    await testRedis.redis.del(`${prefix}contract-key`);
  });
});

describe("concurrency: debounce", () => {
  test("rapid dispatches result in fewer executions than dispatches", async () => {
    await withRunner(async (runner) => {
      for (const n of [1, 2, 3, 4, 5]) await runner.dispatch("test:job:debounce-job", { n });
      await waitForSomeRun("debounce-job", { delays: [500, 1000, 2000] });

      expect(runsOf("debounce-job").length).toBeLessThan(5);
      expect(runsOf("debounce-job").length).toBeGreaterThanOrEqual(1);
    });
  });
});

describe("concurrency: replace", () => {
  test("enqueuer-only: each dispatch removes prior waiting peers", async () => {
    // No consumer, so jobs stay waiting and three dispatches must leave one.
    const queueNamePrefix = testRunQueueNamePrefix("kumiko-test");
    await withRunner(
      async (runner) => {
        const id1 = await runner.dispatch("test:job:replace-job", { n: 1 });
        const id2 = await runner.dispatch("test:job:replace-job", { n: 2 });
        const id3 = await runner.dispatch("test:job:replace-job", { n: 3 });
        expect(id1).toBeDefined();
        expect(id2).toBeDefined();
        expect(id3).toBeDefined();
        expect(id1).not.toBe("skipped");
        expect(id3).not.toBe(id1);

        const queue = openQueue(queueNamePrefix);
        try {
          const waiting = (await queue.getWaiting()).filter(
            (job) => job.name === "test:job:replace-job",
          );
          expect(waiting).toHaveLength(1);
          expect(waiting[0]?.data.n).toBe(3);
        } finally {
          await queue.close();
        }
      },
      { consumerLane: undefined, queueNamePrefix },
    );
  });
});

describe("concurrency: maxPerTenant", () => {
  const SKIPPED = "skipped:max-per-tenant";

  test("max=2: third dispatch for same tenant is skipped, other tenant unaffected", async () => {
    await withRunner(async (runner) => {
      perTenantJobs.hold();
      try {
        const dispatchFor = (tenant: string, n: number) =>
          runner.dispatch("test:job:per-tenant-limited", { n, _tenantId: tenant });
        expect(await dispatchFor("tenant-a", 1)).not.toBe(SKIPPED);
        expect(await dispatchFor("tenant-a", 2)).not.toBe(SKIPPED);
        // The first two are held active, so the third always meets the cap.
        expect(await dispatchFor("tenant-a", 3)).toBe(SKIPPED);
        expect(await dispatchFor("tenant-b", 4)).not.toBe(SKIPPED);

        perTenantJobs.release();
        // Poll until BullMQ has drained the jobs and the bucket accepts again.
        await waitFor(async () => (await dispatchFor("tenant-a", 5)) !== SKIPPED);
      } finally {
        perTenantJobs.release();
      }
    });
  });

  test("missing _tenantId disables the guard (backwards-compatible)", async () => {
    await withRunner(async (runner) => {
      for (let n = 0; n < 4; n++) {
        expect(await runner.dispatch("test:job:per-tenant-limited", { n })).not.toBe(SKIPPED);
      }
    });
  });
});

// --- Logger and correlation propagation ---

describe("job logger", () => {
  test("handler can call info/warn/error/debug/child without throw", async () => {
    await withRunner(async (runner) => {
      await runner.dispatch("test:job:log-probe", { n: 1 });
      await waitForSomeRun("log-probe");
    });
  });

  // Inspects createJobLogger's output: a child() dropping its context or a warn()
  // mapped to debug would otherwise stay green.
  test("info/warn/error keep their level; debug is dropped; child merges context", async () => {
    let capturedLogs: JobLogEntry[] = [];
    await withRunner(
      async (runner) => {
        await runner.dispatch("test:job:log-probe", { n: 1 });
        await waitFor(() => {
          expect(capturedLogs.length).toBeGreaterThan(0);
        });
      },
      {
        onJobComplete: (jobName, _id, _duration, logs) => {
          if (jobName === "test:job:log-probe") capturedLogs = logs;
        },
      },
    );

    // debug() is a no-op by design; the fourth entry comes from child().info(...).
    expect(capturedLogs).toHaveLength(4);
    expect(capturedLogs.map((l) => l.level)).toEqual(["info", "warn", "error", "info"]);
    expect(capturedLogs[0]?.message).toContain("log-probe-info");
    expect(capturedLogs[3]?.message).toContain("log-probe-child");
    expect(capturedLogs[3]?.message).toContain("probe");
    expect(capturedLogs[3]?.message).toContain("true");
  });
});

describe("correlation propagation", () => {
  async function probedPayload(dispatch: () => Promise<unknown>) {
    await dispatch();
    await waitForRuns("correlation-probe", 1);
    return runsOf("correlation-probe")[0]?.payload;
  }

  test("dispatch inside requestContext.run passes correlationId into the job", async () => {
    await withRunner(async (runner) => {
      const outer = { requestId: "req-outer", correlationId: "carry-me-across-bullmq" };
      const seen = await probedPayload(() =>
        requestContext.run(outer, async () => {
          await runner.dispatch("test:job:correlation-probe", { n: 1 });
        }),
      );
      expect(seen?.["observedCorrelationId"]).toBe("carry-me-across-bullmq");
      // requestId is fresh per job run, NOT the scheduler's requestId.
      expect(seen?.["observedRequestId"]).not.toBe("req-outer");
      expect(typeof seen?.["observedRequestId"]).toBe("string");
    });
  });

  test("dispatch outside any request-context: job gets a fresh correlationId", async () => {
    await withRunner(async (runner) => {
      const seen = await probedPayload(() =>
        runner.dispatch("test:job:correlation-probe", { n: 2 }),
      );
      expect(typeof seen?.["observedCorrelationId"]).toBe("string");
      // Without a parent context the new requestId is mirrored onto correlationId.
      expect(seen?.["observedCorrelationId"]).toBe(seen?.["observedRequestId"]);
    });
  });
});

// --- Error handling and perTenant fan-out ---

describe("error handling", () => {
  const failuresOf = (jobName: string) => {
    const errors: string[] = [];
    const onJobFailed: JobRunnerOptions["onJobFailed"] = (failed, _id, error) => {
      if (failed === jobName) errors.push(error);
    };
    return { errors, onJobFailed };
  };

  test("failing job is caught, does not crash worker", async () => {
    await withRunner(async (runner) => {
      expect(await runner.dispatch("test:job:failing-job")).toBeDefined();
      // A crashed worker would never run this one.
      await runner.dispatch("test:job:manual-report", { after: "failure" });
      await waitForSomeRun("manual-report");
    });
  });

  test("onJobFailed receives the handler error on each attempt", async () => {
    const { errors, onJobFailed } = failuresOf("test:job:failing-job");
    const starts: JobMeta[] = [];
    await withRunner(
      async (runner) => {
        await runner.dispatch("test:job:failing-job");
        // retries: 1, so two attempts
        await waitFor(() => {
          expect(errors.length).toBeGreaterThanOrEqual(2);
        });
        expect(errors.every((error) => error === "intentional failure")).toBe(true);
        expect(starts.map((s) => s.attempt)).toEqual([1, 2]);

        // Worker still alive after exhausted retries
        await runner.dispatch("test:job:manual-report", { after: "retries" });
        await waitFor(() => {
          expect(runsOf("manual-report").some((e) => e.payload["after"] === "retries")).toBe(true);
        });
      },
      {
        onJobStart: (name, _id, meta) => {
          if (name === "test:job:failing-job") starts.push(meta);
        },
        onJobFailed,
      },
    );
  });

  test("ctx.dispatch.write throws before attachDispatcher() has run", async () => {
    const { errors, onJobFailed } = failuresOf("test:job:write-probe");
    await withRunner(
      async (runner) => {
        await runner.dispatch("test:job:write-probe");
        await waitFor(() => {
          expect(errors.length).toBeGreaterThanOrEqual(1);
        });
        expect(errors[0]).toContain(
          "JobContext.write called before dispatcher attached — call attachDispatcher() first",
        );
      },
      { onJobFailed },
    );
  });

  // The wrapper of the first row throws before fan-out (and before onJobFailed).
  test.each([
    ["without getActiveTenantIds fails the wrapper", "per-tenant-fanout", undefined],
    [
      "with onlyTenants skips a listed tenant that is not active",
      "per-tenant-only-one",
      async () => [OTHER_ACTIVE_TENANT_ID],
    ],
  ])("perTenant %s; worker stays alive", async (_name, job, getActiveTenantIds) => {
    await withRunner(
      async (runner) => {
        await runner.dispatch(`test:job:${job}`, { n: 1 });
        await waitForNoPendingJobs(runner);
        expect(runsOf(job)).toHaveLength(0);

        await runner.dispatch("test:job:manual-report", { after: "miss" });
        await waitForSomeRun("manual-report");
      },
      { getActiveTenantIds },
    );
  });

  test("perTenant with getActiveTenantIds fans out one run per tenant", async () => {
    const tenants = tenantIds("per-tenant-fanout-a", "per-tenant-fanout-b");
    await withRunner(
      async (runner) => {
        await runner.dispatch("test:job:per-tenant-fanout", { n: 7 });
        await waitForRuns("per-tenant-fanout", 2);
        expect(runsOf("per-tenant-fanout").every((e) => e.payload["n"] === 7)).toBe(true);
      },
      { getActiveTenantIds: async () => tenants },
    );
  });

  test.each([
    [
      "includeSystemTenant adds a run for the system tenant",
      "per-tenant-with-system",
      tenantIds("with-system-a", "with-system-b"),
      ["with-system-a", "with-system-b", SYSTEM_TENANT_ID],
    ],
    [
      "includeSystemTenant does not duplicate a supplied system tenant",
      "per-tenant-with-system",
      tenantIds("with-system-c", SYSTEM_TENANT_ID),
      ["with-system-c", SYSTEM_TENANT_ID],
    ],
    [
      "without includeSystemTenant an active system-tenant row gets no run",
      "per-tenant-fanout",
      tenantIds("no-system-a", SYSTEM_TENANT_ID),
      ["no-system-a"],
    ],
    [
      "onlyTenants runs only for the listed active tenant",
      "per-tenant-only-one",
      [ONLY_TENANT_ID, OTHER_ACTIVE_TENANT_ID],
      [ONLY_TENANT_ID],
    ],
  ])("%s", async (_name, job, activeTenants, expected) => {
    await withRunner(
      async (runner) => {
        await runner.dispatch(`test:job:${job}`, {});
        await waitForRuns(job, expected.length);
        await waitForNoPendingJobs(runner);
        expect(
          runsOf(job)
            .map((e) => e.payload["ranFor"])
            .sort(),
        ).toEqual([...expected].sort());
      },
      { getActiveTenantIds: async () => activeTenants },
    );
  });
});

// --- perTenant across multiple runner instances (prod runs N worker replicas) ---
// Own features and logs: a per-second cron must not tick during the other tests.

type TenantRun = { tenantId: string; runnerTag: string };

function fanoutFeature(
  featureName: string,
  trigger: JobDefinition["trigger"],
  handler: JobDefinition["handler"],
) {
  return defineFeature(featureName, (r) => {
    r.job({ name: "fanout", trigger, perTenant: true, handler });
  });
}

// Each runner gets a stub db carrying its tag: a cheap, already-threaded channel
// for "which runner instance ran this".
const taggedContext = (runnerTag: string): AppContext => ({
  db: { runnerTag } as unknown as AppContext["db"],
});

const taggedRun =
  (log: TenantRun[], delayMs = 0): JobDefinition["handler"] =>
  async (_payload, ctx) => {
    if (delayMs > 0) await sleep(delayMs);
    const db = unscopedRunnerOf(tenantDbRunner(ctx.db)) as unknown as { runnerTag: string }; // @cast-boundary test fixture: stub runner carries a tag
    log.push({ tenantId: String(ctx.systemUser.tenantId), runnerTag: db.runnerTag });
  };

const tenantRun =
  (log: Array<{ tenantId: string }>): JobDefinition["handler"] =>
  async (_payload, ctx) => {
    log.push({ tenantId: String(ctx.systemUser.tenantId) });
  };

function countedTenants(tenants: TenantId[]) {
  const counter = {
    calls: 0,
    getActiveTenantIds: async () => {
      counter.calls++;
      return tenants;
    },
  };
  return counter;
}

// Slices to the drained prefix, so a late tick landing during stop() cannot break the
// multiset check. wrapperCalls is bumped before each child dispatch, so the ceiling is safe.
function expectEveryRunFannedOut(
  log: Array<{ tenantId: string }>,
  tenants: TenantId[],
  drainedCalls: number,
  wrapperCalls: number,
): void {
  expect(log.length).toBeLessThanOrEqual(wrapperCalls * tenants.length);
  const seen = log.slice(0, drainedCalls * tenants.length).map((e) => e.tenantId);
  const expected = Array.from({ length: drainedCalls }, () => tenants).flat();
  expect(seen.sort()).toEqual(expected.sort());
}

describe("perTenant across multiple runner instances", () => {
  test("a cron tick fires the perTenant wrapper once, not once per runner instance", async () => {
    const log: TenantRun[] = [];
    const feature = fanoutFeature("multicron", everySecond, taggedRun(log));
    const tenants = tenantIds("multi-cron-a", "multi-cron-b");
    const counter = countedTenants(tenants);
    const queueNamePrefix = testRunQueueNamePrefix("kumiko-test-multi-cron");
    const [runnerA, runnerB] = ["runner-a", "runner-b"].map((tag) =>
      makeRunner(feature, {
        queueNamePrefix,
        context: taggedContext(tag),
        getActiveTenantIds: counter.getActiveTenantIds,
      }),
    );
    // Query BullMQ directly: a log-to-wrapperCalls ratio stays constant whether
    // the wrapper fired once or twice per tick.
    const rawQueue = openQueue(queueNamePrefix);
    let drainedCalls = 0;
    try {
      await runnerA?.start();
      await runnerB?.start();
      // The once-per-tick proof: both start() calls upsert the same schedulerId; two
      // entries would mean two independent repeat timers.
      expect(await rawQueue.getJobSchedulersCount()).toBe(1);
      // Assert the drain state while workers are still up; stop() tears down consumers.
      await waitFor(
        () => {
          expect(counter.calls).toBeGreaterThanOrEqual(1);
          expect(log.length).toBe(counter.calls * tenants.length);
          drainedCalls = counter.calls;
        },
        { delays: [2000, 3000, 5000] },
      );
    } finally {
      await runnerA?.stop();
      await runnerB?.stop();
      await rawQueue.close();
    }
    // Secondary: each wrapper run that did happen fanned out to every tenant once.
    expectEveryRunFannedOut(log, tenants, drainedCalls, counter.calls);
  });

  test("manual per-tenant fan-out distributes children across both worker instances", async () => {
    const log: TenantRun[] = [];
    // The delay keeps both instances racing for children; a fast single worker could
    // otherwise drain the batch before the other one's queue-pop wakes up.
    const feature = fanoutFeature("multiworker", manual, taggedRun(log, 80));
    // 12 exceeds one worker's hardcoded concurrency (5).
    const tenants = tenantIds(...Array.from({ length: 12 }, (_, i) => `multi-worker-${i}`));
    const queueNamePrefix = testRunQueueNamePrefix("kumiko-test-multi-worker");
    const [runnerA, runnerB] = ["runner-a", "runner-b"].map((tag) =>
      makeRunner(feature, {
        queueNamePrefix,
        context: taggedContext(tag),
        getActiveTenantIds: async () => tenants,
      }),
    );
    try {
      await runnerA?.start();
      await runnerB?.start();
      await runnerA?.dispatch("multiworker:job:fanout");
      await waitFor(
        () => {
          expect(log.length).toBe(tenants.length);
        },
        { delays: [200, 300, 500, 1000] },
      );
    } finally {
      await runnerA?.stop();
      await runnerB?.stop();
    }

    expect(log.map((e) => e.tenantId).sort()).toEqual([...tenants].sort());
    const tagsUsed = new Set(log.map((e) => e.runnerTag));
    expect(tagsUsed.has("runner-a")).toBe(true);
    expect(tagsUsed.has("runner-b")).toBe(true);
  });
});

// The wrapper's job id derives each child's job id (perTenantChildJobId): a second run for
// the SAME trigger must not double the fan-out, two DIFFERENT triggers must both fan out.
describe("perTenant wrapper re-run for the same trigger", () => {
  test("a wrapper fired twice for one trigger enqueues exactly one child per tenant", async () => {
    const log: Array<{ tenantId: string }> = [];
    const feature = fanoutFeature("multidedup", manual, tenantRun(log));
    const tenants = tenantIds("dedup-a", "dedup-b", "dedup-c");
    const queueNamePrefix = testRunQueueNamePrefix("kumiko-test-dedup");
    const runner = makeRunner(feature, {
      queueNamePrefix,
      getActiveTenantIds: async () => tenants,
    });
    const rawQueue = openQueue(queueNamePrefix);
    const wrapperJobId = "fixed-wrapper-run";
    const addWrapper = () =>
      rawQueue.add("_perTenant:multidedup:job:fanout", {}, { jobId: wrapperJobId });
    try {
      await runner.start();
      await addWrapper();
      await waitFor(() => expect(log.length).toBe(tenants.length), {
        delays: [200, 300, 500, 1000],
      });

      // Same trigger again: remove the completed wrapper and re-add a separate Job with
      // the SAME id, so handleJob() sees the identical bullJob.id.
      await (await rawQueue.getJob(wrapperJobId))?.remove();
      await addWrapper();
      await waitFor(async () => {
        expect(await rawQueue.getJobState(wrapperJobId)).toBe("completed");
      });
      await waitForNoPendingJobs(runner);
    } finally {
      await runner.stop();
      await rawQueue.close();
    }

    expect(log.length).toBe(tenants.length);
    expect(log.map((e) => e.tenantId).sort()).toEqual([...tenants].sort());
  });

  test("two consecutive cron ticks each still enqueue one child per tenant", async () => {
    const log: Array<{ tenantId: string }> = [];
    const feature = fanoutFeature("multidedupcron", everySecond, tenantRun(log));
    const tenants = tenantIds("dedup-cron-a", "dedup-cron-b");
    const counter = countedTenants(tenants);
    const runner = makeRunner(feature, {
      queueNamePrefix: testRunQueueNamePrefix("kumiko-test-dedup-cron"),
      getActiveTenantIds: counter.getActiveTenantIds,
    });
    let drainedCalls = 0;
    try {
      await runner.start();
      // Two ticks get two distinct repeat-job ids; a wrongly cross-tick dedup would
      // collapse the second tick's entries into the first.
      await waitFor(
        () => {
          expect(counter.calls).toBeGreaterThanOrEqual(2);
          expect(log.length).toBe(counter.calls * tenants.length);
          drainedCalls = counter.calls;
        },
        { delays: [1500, 2000, 3000] },
      );
    } finally {
      await runner.stop();
    }
    expectEveryRunFannedOut(log, tenants, drainedCalls, counter.calls);
  });
});

describe("handleEvent maxPerTenant", () => {
  test("skips enqueue when tenant is already at the cap", async () => {
    await withRunner(async (runner) => {
      perTenantJobs.hold();
      try {
        const user = { ...TestUsers.admin, tenantId: "cap-tenant-evt" };
        await runner.handleEvent("test:event:capped-event", { n: 1 }, user);
        await runner.handleEvent("test:event:capped-event", { n: 2 }, user);
        await waitForRuns("per-tenant-limited-event", 2);
        // The two started jobs stay active, so a wrongly enqueued third would start at
        // once (worker concurrency 5) and log, which polling the log catches.
        await runner.handleEvent("test:event:capped-event", { n: 3 }, user);
        // kumiko-lint-ignore test-timeouts #3118 asserts a negative (stays capped) at each checkpoint
        for (const delayMs of [50, 100, 200, 400]) {
          await sleep(delayMs);
          expect(runsOf("per-tenant-limited-event").length).toBe(2);
        }
      } finally {
        perTenantJobs.release();
      }
    });
  });
});

describe("handleEvent retries", () => {
  test("an event-triggered job with retries retries on failure and succeeds", async () => {
    eventRetryAttemptCount = 0;
    await withRunner(async (runner) => {
      const user = { ...TestUsers.admin, tenantId: "retry-tenant-evt" };
      await runner.handleEvent("test:event:retry-event-trigger", { n: 1 }, user);
      await waitForRuns("event-retry-succeeds", 2);
    });
    expect(eventRetryAttemptCount).toBe(2);
  });
});

// --- Registry ---

describe("job registry", () => {
  test("getAllJobs returns all registered jobs with feature prefix", () => {
    const jobs = createRegistry([testFeature]).getAllJobs();
    for (const name of ["boot-sync", "scheduled", "manual-report", "skip-job"]) {
      expect(jobs.has(`test:job:${name}`)).toBe(true);
    }
  });

  test("getJob returns job definition", () => {
    const job = createRegistry([testFeature]).getJob("test:job:skip-job");
    expect(job).toBeDefined();
    expect(job?.concurrency).toBe("skip");
  });

  test("boot job has runOnBoot flag", () => {
    const job = createRegistry([testFeature]).getJob("test:job:boot-sync");
    expect(job).toBeDefined();
    expect(job?.runOnBoot).toBe(true);
  });
});

// A feature with one manual job named "check", overridden per case.
function jobFeature(featureName: string, definition: Partial<JobDefinition> = {}) {
  return defineFeature(featureName, (r) => {
    r.job({ name: "check", trigger: manual, handler: async () => {}, ...definition });
  });
}

// --- Boot gates: only an inline gate can abort a boot ---

describe("boot gates", () => {
  const gateLog: string[] = [];
  const GATE_FAILURE = "required legal blocks are not seeded";
  const gatePrefix = () => testRunQueueNamePrefix("kumiko-gate");
  const failingGate: JobDefinition["handler"] = async () => {
    throw new Error(GATE_FAILURE);
  };

  async function withGate(
    feature: ReturnType<typeof defineFeature>,
    fn: (runner: JobRunner) => Promise<void>,
  ): Promise<void> {
    const queueNamePrefix = gatePrefix();
    const runner = makeRunner(feature, { queueNamePrefix });
    try {
      await fn(runner);
    } finally {
      await runner.stop();
      await purge(queueNamePrefix);
    }
  }

  test("a throwing gate rejects start() and stops the remaining boot wiring", async () => {
    const feature = defineFeature("failgate", (r) => {
      r.job({ name: "check", trigger: manual, bootGate: true, handler: failingGate });
      r.job({
        name: "afterGate",
        trigger: manual,
        runOnBoot: true,
        handler: async () => {
          gateLog.push("after-gate");
        },
      });
    });
    const prefix = gatePrefix();
    const runner = makeRunner(feature, { queueNamePrefix: prefix });
    gateLog.length = 0;
    // A typo in the name would make the boot-job-id assertion pass vacuously.
    const afterGateName = "failgate:job:after-gate";
    expect(createRegistry([feature]).getJob(afterGateName)).toBeDefined();
    const queue = openQueue(prefix);

    try {
      // The gate's own message must survive: which blocks are missing is the whole value.
      await expect(runner.start()).rejects.toThrow(GATE_FAILURE);
      expect(await queue.getJob(bootJobIdForJobName(afterGateName))).toBeUndefined();
      expect(gateLog).toEqual([]);
    } finally {
      await queue.close();
      await runner.stop();
      await purge(prefix);
    }
  });

  test("a job queued before boot is not consumed while the gate fails", async () => {
    const executed: string[] = [];
    const feature = defineFeature("queuedgate", (r) => {
      r.job({
        name: "check",
        trigger: manual,
        bootGate: true,
        handler: async () => {
          await sleep(300);
          throw new Error(GATE_FAILURE);
        },
      });
      r.job({
        name: "pending",
        trigger: manual,
        handler: async () => {
          executed.push("pending");
        },
      });
    });
    const prefix = gatePrefix();
    const runner = makeRunner(feature, { queueNamePrefix: prefix });
    const queue = openQueue(prefix);
    try {
      const pendingJob = await queue.add("queuedgate:job:pending", {});
      await expect(runner.start()).rejects.toThrow(GATE_FAILURE);
      expect(await pendingJob.getState()).toBe("waiting");
      expect(executed).toEqual([]);
    } finally {
      await queue.close();
      await runner.stop();
      await purge(prefix);
    }
  });

  test("a hung gate rejects start() naming the gate once its timeout elapses", async () => {
    let releaseGate: () => void = () => {};
    const gateHang = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const feature = jobFeature("hunggate", {
      bootGate: true,
      timeout: 150,
      handler: async () => {
        await gateHang;
      },
    });
    await withGate(feature, async (runner) => {
      try {
        await expect(runner.start()).rejects.toThrow(
          /boot gate "hunggate:job:check" did not finish within 150ms/,
        );
      } finally {
        releaseGate();
      }
    });
  });

  const slowGate = (featureName: string, lifecycle: string[]) =>
    jobFeature(featureName, {
      bootGate: true,
      timeout: 100,
      handler: async () => {
        await sleep(400);
        lifecycle.push("gate-finished");
      },
    });

  test("stop() waits for a timed-out gate so it cannot write after shutdown", async () => {
    const lifecycle: string[] = [];
    const prefix = gatePrefix();
    const runner = makeRunner(slowGate("abandonedgate", lifecycle), { queueNamePrefix: prefix });
    try {
      await expect(runner.start()).rejects.toThrow(/did not finish within 100ms/);
      await runner.stop();
      expect(lifecycle).toEqual(["gate-finished"]);
    } finally {
      await purge(prefix);
    }
  });

  test("a failed start() settles the timed-out gate without a stop() call", async () => {
    const lifecycle: string[] = [];
    await withGate(slowGate("settledgate", lifecycle), async (runner) => {
      await expect(runner.start()).rejects.toThrow(/did not finish within 100ms/);
      expect(lifecycle).toEqual(["gate-finished"]);
    });
  });

  test("a gate with retries still sees finalAttempt on its only run", async () => {
    const seen: boolean[] = [];
    const feature = jobFeature("retrygate", {
      bootGate: true,
      retries: 2,
      handler: async (_payload, ctx) => {
        seen.push(ctx.finalAttempt);
        throw new Error(GATE_FAILURE);
      },
    });
    await withGate(feature, async (runner) => {
      await expect(runner.start()).rejects.toThrow(GATE_FAILURE);
      expect(seen).toEqual([true]);
    });
  });

  test("a gate runs on every start, unlike a deduped runOnBoot job", async () => {
    const feature = defineFeature("everygate", (r) => {
      r.job({
        name: "check",
        trigger: manual,
        bootGate: true,
        handler: async () => {
          gateLog.push("gate");
        },
      });
      r.job({
        name: "once",
        trigger: manual,
        runOnBoot: true,
        handler: async () => {
          gateLog.push("boot");
        },
      });
    });
    const prefix = gatePrefix();
    const logCount = (entry: string) => gateLog.filter((e) => e === entry).length;
    gateLog.length = 0;

    const first = makeRunner(feature, { queueNamePrefix: prefix });
    await first.start();
    await waitFor(() => {
      expect(logCount("boot")).toBe(1);
    });
    await first.stop();

    const second = makeRunner(feature, { queueNamePrefix: prefix });
    try {
      await second.start();
      await waitFor(() => {
        expect(logCount("gate")).toBe(2);
      });
      // A wrongly re-enqueued boot job would sit in the queue or run; assert absence
      // only once the queue has drained.
      const queue = openQueue(prefix);
      try {
        await waitFor(async () => {
          const counts = await queue.getJobCounts("waiting", "active", "delayed", "prioritized");
          expect(counts).toMatchObject({ waiting: 0, active: 0, delayed: 0, prioritized: 0 });
        });
      } finally {
        await queue.close();
      }
      // The persistent boot marker from the first start skips re-enqueueing,
      // which is why runOnBoot cannot gate a deploy.
      expect(logCount("boot")).toBe(1);
    } finally {
      await second.stop();
      await purge(prefix);
    }
  });

  const onlyTenants = (featureName: string, definition: Partial<JobDefinition>) =>
    jobFeature(featureName, { name: "sweep", onlyTenants: [ONLY_TENANT_ID], ...definition });

  test.each([
    [
      "includeSystemTenant without perTenant",
      jobFeature("sysflag", { name: "sweep", includeSystemTenant: true }),
      'Job "sysflag:job:sweep" sets includeSystemTenant without perTenant',
    ],
    [
      "onlyTenants without perTenant",
      onlyTenants("onlyten1", {}),
      'Job "onlyten1:job:sweep" sets onlyTenants without perTenant',
    ],
    [
      "onlyTenants on an event trigger",
      defineFeature("onlyten2", (r) => {
        r.defineEvent("ping", z.object({}), { piiFields: "none" });
        r.job({
          name: "sweep",
          trigger: { on: "onlyten2:event:ping" },
          perTenant: true,
          onlyTenants: [ONLY_TENANT_ID],
          handler: async () => {},
        });
      }),
      'Job "onlyten2:job:sweep" sets onlyTenants on an event trigger; event-triggered runs take the event\'s tenant',
    ],
    [
      "an empty onlyTenants list",
      onlyTenants("onlyten3", { perTenant: true, onlyTenants: [] }),
      'Job "onlyten3:job:sweep" sets an empty onlyTenants list',
    ],
    [
      "onlyTenants with includeSystemTenant",
      onlyTenants("onlyten4", { perTenant: true, includeSystemTenant: true }),
      'Job "onlyten4:job:sweep" cannot combine onlyTenants with includeSystemTenant',
    ],
    [
      "a non-tenant-id in onlyTenants",
      onlyTenants("onlyten5", { perTenant: true, onlyTenants: ["not-a-uuid"] }),
      'Job "onlyten5:job:sweep" lists "not-a-uuid" in onlyTenants, which is not a tenant id',
    ],
    [
      "the system tenant in onlyTenants",
      onlyTenants("onlyten6", { perTenant: true, onlyTenants: [SYSTEM_TENANT_ID] }),
      'Job "onlyten6:job:sweep" lists the system tenant in onlyTenants; a job without perTenant already runs for it',
    ],
    [
      "bootGate with perTenant",
      jobFeature("pergate", { bootGate: true, perTenant: true }),
      /bootGate with perTenant/,
    ],
    [
      "bootGate with sequential concurrency",
      jobFeature("seqgate", { bootGate: true, concurrency: "sequential" }),
      /bootGate with concurrency/,
    ],
    [
      "bootGate with runOnBoot",
      jobFeature("bootgate", { bootGate: true, runOnBoot: true }),
      /bootGate with runOnBoot/,
    ],
  ])("boot rejects %s", (_name, feature, message) => {
    expect(() => createRegistry([feature])).toThrow(message);
  });

  test("maxPerTenant rejects a non-positive limit, a bad deferMs and defer with bootGate", () => {
    const registryFor = (
      maxPerTenant: JobDefinition["maxPerTenant"],
      extra: { readonly bootGate?: boolean } = {},
    ) => createRegistry([jobFeature("badcap", { maxPerTenant, ...extra })]);
    const badLimitError = /maxPerTenant limit must be a positive integer/;

    for (const badLimit of [0, -1, 1.5]) {
      expect(() => registryFor(badLimit)).toThrow(badLimitError);
      expect(() => registryFor({ limit: badLimit, onLimit: "defer" })).toThrow(badLimitError);
    }
    for (const badDeferMs of [0, -5, 1.5]) {
      expect(() => registryFor({ limit: 1, onLimit: "defer", deferMs: badDeferMs })).toThrow(
        /maxPerTenant\.deferMs must be a positive integer/,
      );
    }
    expect(() => registryFor({ limit: 1, onLimit: "defer" }, { bootGate: true })).toThrow(
      /bootGate with maxPerTenant onLimit "defer"/,
    );
    expect(() => registryFor({ limit: 1, onLimit: "skip" }, { bootGate: true })).not.toThrow();
    expect(() => registryFor(2)).not.toThrow();
  });

  test("object-form backoff.delayMs must be a positive integer", () => {
    for (const delayMs of [0, -5, 1.5]) {
      const feature = jobFeature("badbackoff", { backoff: { type: "fixed", delayMs } });
      expect(() => createRegistry([feature])).toThrow(
        /backoff\.delayMs must be a positive integer/,
      );
    }
    const objectForm = jobFeature("goodbackoffobject", {
      backoff: { type: "exponential", delayMs: 100 },
    });
    expect(() => createRegistry([objectForm])).not.toThrow();
    const stringForm = jobFeature("goodbackoffstring", { backoff: "fixed" });
    expect(() => createRegistry([stringForm])).not.toThrow();
  });
});

describe("runner lifecycle: immediate stop", () => {
  test("stop() right after construction leaves no unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      for (let i = 0; i < 20; i++) {
        const queueNamePrefix = testRunQueueNamePrefix(`kumiko-test-stop-${i}`);
        // No await between construction and stop(): the Queue connection is
        // guaranteed to still be 'initializing' here.
        await makeRunner(testFeature, { queueNamePrefix }).stop();
      }
      // Rejections surface on later event-loop turns; yield a bounded number of them.
      for (let turn = 0; turn < 100; turn++) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toEqual([]);
  });
});

describe("maxPerTenant defer", () => {
  const TENANT_BUSY = "defer-tenant-busy";
  const TENANT_OTHER = "defer-tenant-other";
  const LIMIT = 2;

  test("defers excess jobs without dropping them, using attempts or reporting failures", async () => {
    const running = new Map<string, number>();
    const peakRunning = new Map<string, number>();
    const startedTenants: string[] = [];
    const completedTenants: string[] = [];
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });

    const deferFeature = jobFeature("deferfx", {
      name: "capped",
      maxPerTenant: { limit: LIMIT, onLimit: "defer", deferMs: 50 },
      retries: 0,
      handler: async (_payload, ctx) => {
        const tenant = String(ctx.systemUser.tenantId);
        const now = (running.get(tenant) ?? 0) + 1;
        running.set(tenant, now);
        peakRunning.set(tenant, Math.max(peakRunning.get(tenant) ?? 0, now));
        startedTenants.push(tenant);
        await gate;
        running.set(tenant, (running.get(tenant) ?? 1) - 1);
        completedTenants.push(tenant);
      },
    });

    const runStarts: string[] = [];
    const runFailures: string[] = [];
    const queueNamePrefix = testRunQueueNamePrefix("kumiko-test-defer");
    const runner = makeRunner(deferFeature, {
      queueNamePrefix,
      onJobStart: (_jobName, jobId) => {
        runStarts.push(jobId);
      },
      onJobFailed: (_jobName, jobId) => {
        runFailures.push(jobId);
      },
    });
    const rawQueue = openQueue(queueNamePrefix);
    const countStarted = (tenant: string) => startedTenants.filter((t) => t === tenant).length;

    try {
      await runner.start();
      const dispatched: string[] = [];
      for (const tenant of [TENANT_BUSY, TENANT_BUSY, TENANT_BUSY, TENANT_BUSY, TENANT_OTHER]) {
        dispatched.push(await runner.dispatch("deferfx:job:capped", { _tenantId: tenant }));
      }
      expect(dispatched.filter((result) => result.startsWith("skipped"))).toEqual([]);

      // The other tenant's job runs while the busy tenant's two slots are held.
      await waitFor(() => {
        expect(countStarted(TENANT_BUSY)).toBe(LIMIT);
        expect(countStarted(TENANT_OTHER)).toBe(1);
      });
      expect(await runner.countPendingJobs()).toBe(5);

      releaseGate();
      await waitFor(() => {
        expect(completedTenants).toHaveLength(5);
      });

      expect(peakRunning.get(TENANT_BUSY)).toBeLessThanOrEqual(LIMIT);
      expect(countStarted(TENANT_BUSY)).toBe(4);
      expect(runFailures).toEqual([]);
      // One run record per job: a deferred pickup leaves no run behind.
      expect(runStarts).toHaveLength(5);
      expect(new Set(runStarts).size).toBe(5);
      // BullMQ marks a job "completed" only after the handler returned.
      await waitFor(async () => {
        const completedJobs = await rawQueue.getJobs(["completed"]);
        expect(completedJobs).toHaveLength(5);
        expect(completedJobs.map((job) => job.attemptsMade)).toEqual([1, 1, 1, 1, 1]);
      });
    } finally {
      releaseGate();
      await runner.stop();
      await rawQueue.close();
      await purge(queueNamePrefix);
    }
  });
});
