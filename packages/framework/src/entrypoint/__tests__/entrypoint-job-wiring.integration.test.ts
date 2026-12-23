// Regression test for the `mergeDispatcherOptions` plumbing.
//
// The job-trigger event consumer enqueues event-triggered jobs. Without a
// jobRunner reference IN the dispatcher's options, event-triggered jobs
// silently drop on every write. The entrypoint factory built the jobRunner
// but never wired it in — this closes that via mergeDispatcherOptions.
//
// `job-event-trigger.integration.ts` only covers the path when the CALLER
// hand-wires `dispatcherOptions: { jobRunner }`. This test pins the
// auto-wiring path that a real app boot uses (`createAllInOneEntrypoint`) —
// so a future refactor that drops the merge fails here instead of silently
// regressing.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sleep, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { type BunTestDb, createTestDb } from "../../db/__tests__/query/bun-test-db.ts";
import {
  createRegistry,
  defineFeature,
  emitEvent,
  type FeatureDefinition,
  type FeatureRegistrar,
} from "../../engine/index.ts";
import { createArchivedStreamsTable, createEventsTable } from "../../event-store/index.ts";
import { createNoopProvider, createPrometheusMeter } from "../../observability/index.ts";
import { createEventConsumerStateTable } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { createAllInOneEntrypoint } from "../index.ts";

const adminUser = TestUsers.admin;

// A `ping` write handler that emits `pinged`, the trigger of every job below.
function registerPing(r: FeatureRegistrar<string>) {
  const pinged = r.defineEvent("pinged", z.object({ msg: z.string() }), { piiFields: "none" });
  r.writeHandler({
    name: "ping",
    schema: z.object({ msg: z.string() }),
    handler: async (event, ctx) => {
      await emitEvent(ctx, pinged, {
        aggregateId: crypto.randomUUID(),
        expectedVersion: 0,
        aggregateType: "pinged",
        payload: { msg: event.payload.msg },
      });
      return { isSuccess: true as const, data: { id: 1, msg: event.payload.msg } };
    },
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });
}

const jobRuns: Array<{ name: string; payload: Record<string, unknown> }> = [];
const runOf = (name: string) => jobRuns.find((run) => run.name === name);

function registerRecordingJob(
  r: FeatureRegistrar<string>,
  feature: string,
  name: string,
  runIn: "api" | "worker",
) {
  r.job({
    name,
    trigger: { on: "pinged" },
    runIn,
    handler: async (payload) => {
      jobRuns.push({ name: `${feature}:job:${name}`, payload });
    },
  });
}

const wiringFeature = defineFeature("wiring", (r) => {
  registerPing(r);
  registerRecordingJob(r, "wiring", "record-ping", "worker");
});

// Mixed-lane feature: one worker-lane + one api-lane job triggered on the same event. The
// all-in-one process spins up both BullMQ workers (one per queue) and both must execute. Proves
// the two-runner construction consumes both lanes — not just that enqueue routing works.
const mixedLaneFeature = defineFeature("mixed", (r) => {
  registerPing(r);
  registerRecordingJob(r, "mixed", "handle-on-worker", "worker");
  registerRecordingJob(r, "mixed", "handle-on-api", "api");
});

const featuresSeenByJob: Array<ReadonlySet<string> | undefined> = [];

const featureGateJobFeature = defineFeature("featuregate", (r) => {
  registerPing(r);
  r.job({
    name: "record-features",
    trigger: { on: "pinged" },
    runIn: "worker",
    handler: async (_payload, context) => {
      featuresSeenByJob.push(context.services.effectiveFeatures?.(adminUser.tenantId));
    },
  });
});

const JWT = "entrypoint-wiring-test-secret-must-be-32-chars!";

let testDb: BunTestDb;
let testRedis: TestRedis;

beforeAll(async () => {
  [testDb, testRedis] = await Promise.all([createTestDb(), createTestRedis()]);
  await createEventsTable(testDb.db);
  await createArchivedStreamsTable(testDb.db);
  await createEventConsumerStateTable(testDb.db);
});

afterAll(async () => {
  await Promise.all([testDb.cleanup(), testRedis.cleanup()]);
});

type AllInOne = ReturnType<typeof createAllInOneEntrypoint>;

async function withStartedAllInOne(
  feature: FeatureDefinition,
  label: string,
  extra: Pick<
    Parameters<typeof createAllInOneEntrypoint>[0],
    "observability" | "dispatcherOptions"
  >,
  run: (entry: AllInOne) => Promise<void>,
) {
  const { host, port, db } = testRedis.redis.options;
  const entry = createAllInOneEntrypoint({
    rowLevelSecurity: "off",
    registry: createRegistry([feature]),
    context: { db: testDb.db, redis: testRedis.redis },
    jwtSecret: JWT,
    redisUrl: `redis://${host}:${port}/${db}`,
    queueNamePrefix: testRunQueueNamePrefix(label),
    ...extra,
  });
  await entry.start();
  try {
    await run(entry);
  } finally {
    await entry.stop();
  }
}

async function expectPingAccepted(entry: AllInOne, feature: string, msg: string) {
  const token = await entry.jwt.sign(adminUser);
  const res = await entry.app.request("/api/write", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ type: `${feature}:write:ping`, payload: { msg } }),
  });
  const result = (await res.json()) as { isSuccess: boolean };
  expect(result.isSuccess).toBe(true);
}

describe("createAllInOneEntrypoint auto-wires jobRunner into command-dispatcher", () => {
  test("event-triggered job runs end-to-end (HTTP write → job-trigger consumer → BullMQ → handler)", async () => {
    jobRuns.length = 0;
    await withStartedAllInOne(wiringFeature, "wiring", {}, async (entry) => {
      await expectPingAccepted(entry, "wiring", "W-1");

      // If mergeDispatcherOptions ever stops wiring the jobRunner, the job-trigger consumer
      // enqueues nothing and waitFor times out. That's the regression this test catches.
      await waitFor(() => {
        const run = runOf("wiring:job:record-ping");
        expect(run).toBeDefined();
        expect(run?.payload["msg"]).toBe("W-1");
      });
    });
  });

  test("all-in-one runs BOTH lane workers — api-lane + worker-lane jobs fire on the same event", async () => {
    jobRuns.length = 0;
    await withStartedAllInOne(mixedLaneFeature, "wiring-mixed", {}, async (entry) => {
      await expectPingAccepted(entry, "mixed", "hi");

      // Both jobs must fire, one per lane queue. If either BullMQ worker failed to start,
      // waitFor times out on the missing entry.
      await waitFor(() => {
        const workerRun = runOf("mixed:job:handle-on-worker");
        const apiRun = runOf("mixed:job:handle-on-api");
        expect(workerRun).toBeDefined();
        expect(apiRun).toBeDefined();
        expect(workerRun?.payload["msg"]).toBe("hi");
        expect(apiRun?.payload["msg"]).toBe("hi");
      });
    });
  });
});

// Regression test — createJobRunner is built from the caller's RAW context, BEFORE buildServer
// merges observability.tracer/meter into a context object of its own. Without threading the
// resolved provider into the job-runner's context, the queue-depth poller's `if (context.meter)`
// guard skipped silently and `/metrics` never showed a kumiko_job_queue_depth data line.
describe("createAllInOneEntrypoint — kumiko_job_queue_depth sees the SAME meter as buildServer", () => {
  test("passing an explicit observability provider makes the queue-depth poller emit real data for BOTH lanes", async () => {
    const meter = createPrometheusMeter();
    const observability = { ...createNoopProvider(), meter };

    await withStartedAllInOne(wiringFeature, "wiring-qd", { observability }, async (entry) => {
      const snapshot = meter.snapshot().get("kumiko_job_queue_depth");
      expect(snapshot).toBeDefined();
      const waitingIn = (lane: string) =>
        snapshot?.slots.find(
          (s) => s.labels?.["lane"] === lane && s.labels?.["state"] === "waiting",
        );
      expect(waitingIn("worker")).toBeDefined();
      expect(waitingIn("api")).toBeDefined();
      // Same instance, not a coincidentally-equal one — proves buildServer and the job-runner's
      // poller wrote into the identical meter.
      expect(entry.observability.meter).toBe(meter);
      // BullMQ's fresh Worker connections are still settling right after start() returns;
      // stopping immediately throws an unrelated "Connection is closed" from ioredis (same
      // artifact documented in job-queue-depth.integration.test.ts).
      await sleep(50);
    });
  });
});

// Regression test — effectiveFeatures was wired into dispatcherOptions (the command-dispatcher's
// feature-gate) but never merged into the job-runner's context, so a job handler reading
// `context.effectiveFeatures?.(tenantId)` always saw undefined in prod.
describe("createAllInOneEntrypoint — job context sees dispatcherOptions.effectiveFeatures", () => {
  test("job handler reads the same effectiveFeatures resolver as the command-dispatcher's feature-gate", async () => {
    featuresSeenByJob.length = 0;
    const dispatcherOptions = {
      effectiveFeatures: () => new Set(["featuregate", "some-feature"]),
    };

    await withStartedAllInOne(
      featureGateJobFeature,
      "wiring-features",
      { dispatcherOptions },
      async (entry) => {
        await expectPingAccepted(entry, "featuregate", "hi");

        // Without the fix this stays empty forever and waitFor times out.
        await waitFor(() => {
          expect(featuresSeenByJob.length).toBeGreaterThan(0);
          expect(featuresSeenByJob[0]?.has("some-feature")).toBe(true);
        });
      },
    );
  });
});
