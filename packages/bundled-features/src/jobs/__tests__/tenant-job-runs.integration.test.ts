// Tenant-visible job run state end to end: writes and direct
// dispatches enqueue jobs that opted in via tenantVisibleRun, and the tenant
// reads queued/running/completed/failed back through jobs:query:tenant-runs —
// over real HTTP, real BullMQ and a real Postgres with the real run-logger.
//
// Two runners share one queue prefix: an enqueuer-only runner (no worker) so
// the queued state stays observable until the consuming runner is started.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { buildServer, type JwtHelper } from "@cosmicdrift/kumiko-framework/api";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createRegistry,
  defineFeature,
  defineWriteHandler,
  emitEvent,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createJobRunner,
  type JobRunner,
  serializeJobSubject,
} from "@cosmicdrift/kumiko-framework/jobs";
import { createEventConsumerStateTable } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  createTestRedis,
  type TestDb,
  type TestRedis,
  testRunQueueNamePrefix,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import type { LiveSources } from "@cosmicdrift/kumiko-types/handlers";
import { UnrecoverableError } from "bullmq";
import type { Hono } from "hono";
import * as z from "zod";
import { deleteStaleJobRuns } from "../db/queries/retention.ts";
import { markStaleJobRunsFailed } from "../db/queries/stale-run-sweep.ts";
import { createJobsFeature } from "../feature.ts";
import { createJobRunLogger } from "../job-run-logger.ts";
import { jobRunLogsTable, jobRunsTable } from "../job-run-table.ts";
import { TENANT_JOB_FAILURE_SOURCE, TENANT_JOB_RUN_SOURCE } from "../live-sources.ts";
import { tenantJobFailuresTable } from "../tenant-job-failure-table.ts";
import { tenantJobRunsTable } from "../tenant-job-run-table.ts";
import { JobQueries } from "../web/constants.ts";

const JWT_SECRET = "tenant-job-runs-integration-secret-key-0123456789";
const PROVIDER_MESSAGE = "openai 429: prompt 'Herr Schmidt, Kennzeichen B-XY-123' rejected";

const tenantA = testTenantId(1);
const tenantB = testTenantId(2);
const userA = createTestUser({ id: 1, tenantId: tenantA, roles: ["Admin"] });
const userB = createTestUser({ id: 2, tenantId: tenantB, roles: ["Admin"] });

type Deferred = { readonly promise: Promise<void>; readonly resolve: () => void };
function deferred(): Deferred {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}
const handlerStarted = deferred();
const handlerRelease = deferred();

const appFeature = defineFeature("app", (r) => {
  const generationRequested = r.defineEvent(
    "generation-requested",
    z.object({ campaignId: z.string(), mode: z.enum(["fail", "hold", "succeed"]) }),
    { piiFields: "none" },
  );
  const plainRequested = r.defineEvent("plain-requested", z.object({ campaignId: z.string() }), {
    piiFields: "none",
  });
  r.writeHandler(
    defineWriteHandler({
      name: "generate",
      description: "Test-only: starts the text generation for one campaign.",
      schema: z.object({ campaignId: z.string(), mode: z.enum(["fail", "hold", "succeed"]) }),
      access: { roles: ["Admin"] },
      handler: async (event, ctx) => {
        await emitEvent(ctx, generationRequested, {
          aggregateId: crypto.randomUUID(),
          aggregateType: "generation-requested",
          expectedVersion: 0,
          payload: { campaignId: event.payload.campaignId, mode: event.payload.mode },
        });
        return { isSuccess: true as const, data: { ...event.payload } };
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "plain",
      description: "Test-only: starts a job without tenantVisibleRun.",
      schema: z.object({ campaignId: z.string() }),
      access: { roles: ["Admin"] },
      handler: async (event, ctx) => {
        await emitEvent(ctx, plainRequested, {
          aggregateId: crypto.randomUUID(),
          aggregateType: "plain-requested",
          expectedVersion: 0,
          payload: { campaignId: event.payload.campaignId },
        });
        return { isSuccess: true as const, data: { ...event.payload } };
      },
    }),
  );

  r.job({
    name: "generateTexts",
    trigger: { on: "generation-requested" },
    tenantVisibleRun: { subjectFields: ["campaignId"] },
    handler: async (payload) => {
      if (payload["mode"] === "fail") throw new Error(PROVIDER_MESSAGE);
      if (payload["mode"] === "hold") {
        handlerStarted.resolve();
        await handlerRelease.promise;
      }
    },
  });

  r.job({ name: "plainJob", trigger: { on: "plain-requested" }, handler: async () => {} });

  r.job({
    name: "unrecoverable",
    trigger: { manual: true },
    retries: 2,
    tenantVisibleRun: {},
    tenantVisibleFailure: { messageKey: "app:errors.unrecoverable" },
    handler: async () => {
      throw new UnrecoverableError("no retry");
    },
  });

  r.job({
    name: "replacing",
    trigger: { manual: true },
    concurrency: "replace",
    tenantVisibleRun: { subjectFields: ["campaignId"] },
    handler: async () => {},
  });
});

let testDb: TestDb;
let testRedis: TestRedis;
let db: DbConnection;
let app: Hono;
let jwt: JwtHelper;
let enqueuer: JobRunner;
let worker: JobRunner;
let eventDispatcher: Awaited<ReturnType<typeof buildServer>>["eventDispatcher"];

beforeAll(async () => {
  testDb = await createTestDb();
  testRedis = await createTestRedis();
  db = testDb.db;

  const registry = createRegistry([appFeature, createJobsFeature()]);
  await createEventsTable(db);
  await createEventConsumerStateTable(db);
  await unsafePushTables(db, {
    jobRunsTable,
    jobRunLogsTable,
    tenantJobFailuresTable,
    tenantJobRunsTable,
  });

  const redisUrl = `redis://${testRedis.redis.options.host}:${testRedis.redis.options.port}/${testRedis.redis.options.db}`;
  const queueNamePrefix = testRunQueueNamePrefix("kumiko-tenant-job-runs");
  enqueuer = createJobRunner({
    registry,
    context: { db },
    redisUrl,
    queueNamePrefix,
    ...createJobRunLogger({ db, registry }),
  });
  worker = createJobRunner({
    registry,
    context: { db },
    redisUrl,
    consumerLane: "worker",
    queueNamePrefix,
    ...createJobRunLogger({ db, registry }),
  });

  const server = buildServer({
    registry,
    context: { db, registry, jobRunner: enqueuer },
    jwtSecret: JWT_SECRET,
    dispatcherOptions: { jobRunner: enqueuer },
  });
  app = server.app;
  jwt = server.jwt;
  eventDispatcher = server.eventDispatcher;
  await eventDispatcher?.ensureRegistered();

  await enqueuer.start();
});

afterAll(async () => {
  await worker.stop();
  await enqueuer.stop();
  await testDb.cleanup();
  await testRedis.cleanup();
});

async function post(path: string, user: SessionUser, body: unknown): Promise<Response> {
  const token = await jwt.sign(user);
  return app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

type StoredRunRow = {
  readonly jobName: string;
  readonly status: string;
  readonly bullJobId: string;
  readonly finishedAt: Temporal.Instant | null;
};

type RunRow = {
  readonly jobName: string;
  readonly subject: Record<string, unknown> | null;
  readonly status: string;
  readonly queuedAt: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
};

async function runs(user: SessionUser, payload: unknown = {}): Promise<RunRow[]> {
  const res = await post("/api/query", user, { type: JobQueries.tenantRuns, payload });
  const body = await res.json();
  expect(res.status, JSON.stringify(body)).toBe(200);
  return body.data.rows;
}

function ofCampaign(user: SessionUser, campaignId: string): Promise<RunRow[]> {
  return runs(user, { jobName: "app:job:generate-texts", subject: { campaignId } });
}

async function generate(
  user: SessionUser,
  campaignId: string,
  mode: "fail" | "hold" | "succeed",
): Promise<void> {
  const res = await post("/api/write", user, {
    type: "app:write:generate",
    payload: { campaignId, mode },
  });
  expect((await res.json()).isSuccess).toBe(true);
  // The job-trigger event consumer enqueues the job from the stored event.
  await eventDispatcher?.runOnce();
}

describe("jobs:query:tenant-runs", () => {
  test("a job that never starts (no worker running) reads as queued with queuedAt and no startedAt right after the enqueue", async () => {
    // Event-triggered (handleEvent)
    await generate(userA, "c1", "succeed");
    const [eventRun] = await ofCampaign(userA, "c1");
    expect(eventRun?.status).toBe("queued");
    expect(eventRun?.queuedAt).not.toBeNull();
    expect(eventRun?.startedAt).toBeNull();
    expect(eventRun?.finishedAt).toBeNull();

    // Direct dispatch (tenant from payload.tenantId)
    await enqueuer.dispatch("app:job:generate-texts", {
      tenantId: tenantA,
      campaignId: "c2",
      mode: "succeed",
    });
    expect((await ofCampaign(userA, "c2")).map((row) => row.status)).toEqual(["queued"]);
  });

  test("a job without tenantVisibleRun leaves no row", async () => {
    const res = await post("/api/write", userA, {
      type: "app:write:plain",
      payload: { campaignId: "c1" },
    });
    expect((await res.json()).isSuccess).toBe(true);
    await eventDispatcher?.runOnce();
    expect(await runs(userA, { jobName: "app:job:plain-job" })).toHaveLength(0);
    expect(
      (await selectMany<StoredRunRow>(db, tenantJobRunsTable, {})).filter(
        (row) => row.jobName === "app:job:plain-job",
      ),
    ).toHaveLength(0);
  });

  test("concurrency replace drops the removed waiting job's queued row", async () => {
    const payload = { tenantId: tenantA, campaignId: "r1" };
    const first = await enqueuer.dispatch("app:job:replacing", payload);
    const second = await enqueuer.dispatch("app:job:replacing", payload);
    expect(second).not.toBe(first);

    const rows = await selectMany<{ bullJobId: string }>(db, tenantJobRunsTable, {
      jobName: "app:job:replacing",
    });
    expect(rows.map((row) => row.bullJobId)).toEqual([second]);
  });

  test("a non-primitive subject does not break the enqueue and records no row", async () => {
    const id = await enqueuer.dispatch("app:job:generate-texts", {
      tenantId: tenantA,
      campaignId: { nested: true },
      mode: "succeed",
    });
    expect(id).not.toBe("unknown");
    expect(await runs(userA, { jobName: "app:job:generate-texts" })).toHaveLength(2);
  });

  test("completed after the worker runs, one finished row per subject", async () => {
    await worker.start();

    await waitFor(async () => {
      expect((await ofCampaign(userA, "c1")).map((row) => row.status)).toEqual(["completed"]);
    });
    const [first] = await ofCampaign(userA, "c1");
    expect(first?.startedAt).not.toBeNull();
    expect(first?.finishedAt).not.toBeNull();

    await generate(userA, "c1", "succeed");
    await waitFor(async () => {
      const rows = await ofCampaign(userA, "c1");
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe("completed");
      expect(rows[0]?.finishedAt).not.toBe(first?.finishedAt);
    });
    expect(
      await selectMany(db, tenantJobRunsTable, {
        tenantId: tenantA,
        subject: serializeJobSubject({ campaignId: "c1" }),
      }),
    ).toHaveLength(1);
  });

  test("a running job reads as running, with its start time", async () => {
    await generate(userA, "c3", "hold");
    await handlerStarted.promise;

    const [running] = await ofCampaign(userA, "c3");
    expect(running?.status).toBe("running");
    expect(running?.startedAt).not.toBeNull();
    expect(running?.finishedAt).toBeNull();

    handlerRelease.resolve();
    await waitFor(async () => {
      expect((await ofCampaign(userA, "c3")).map((row) => row.status)).toEqual(["completed"]);
    });
  });

  test("a failed final attempt reads as failed without any error text", async () => {
    await generate(userA, "c4", "fail");
    await waitFor(async () => {
      expect((await ofCampaign(userA, "c4")).map((row) => row.status)).toEqual(["failed"]);
    });
    const res = await post("/api/query", userA, { type: JobQueries.tenantRuns, payload: {} });
    const raw = await res.text();
    expect(raw).not.toContain(PROVIDER_MESSAGE);
    expect(raw).not.toContain("openai");
  });

  test("an unrecoverable error with retries left reads as failed, not queued", async () => {
    await enqueuer.dispatch("app:job:unrecoverable", { tenantId: tenantA });
    await waitFor(async () => {
      expect(
        (await runs(userA, { jobName: "app:job:unrecoverable" })).map((row) => row.status),
      ).toEqual(["failed"]);
    });
    // tenantVisibleFailure records at once as well, not after the retry budget.
    expect(
      await selectMany(db, tenantJobFailuresTable, { jobName: "app:job:unrecoverable" }),
    ).toHaveLength(1);
  });

  test("rows carry exactly the documented keys", async () => {
    const rows = await runs(userA);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual([
        "finishedAt",
        "jobName",
        "queuedAt",
        "startedAt",
        "status",
        "subject",
      ]);
    }
  });

  test("a fractional limit is rejected", async () => {
    const res = await post("/api/query", userA, {
      type: JobQueries.tenantRuns,
      payload: { limit: 2.5 },
    });
    expect(res.status).toBe(400);
  });

  test("another tenant sees nothing, and a tenantId in the payload is ignored", async () => {
    expect(await runs(userB)).toHaveLength(0);
    expect(await runs(userB, { tenantId: tenantA })).toHaveLength(0);

    await generate(userB, "c1", "succeed");
    await waitFor(async () => {
      expect((await ofCampaign(userB, "c1")).map((row) => row.status)).toEqual(["completed"]);
    });
    const withForeignTenantId = await runs(userB, { tenantId: tenantA });
    expect(withForeignTenantId.map((row) => row.subject?.["campaignId"])).toEqual(["c1"]);
    // Tenant A's own c1 run is untouched by B's run of the same subject.
    expect((await ofCampaign(userA, "c1")).map((row) => row.status)).toEqual(["completed"]);
  });
});

describe("tenant run state in the run-logger", () => {
  const logger = (registry: Parameters<typeof createJobRunLogger>[0]["registry"]) =>
    createJobRunLogger({ db, registry });
  const registry = createRegistry([appFeature, createJobsFeature()]);
  const job = "app:job:logger-probe";
  const finished = (finalAttempt: boolean) => ({
    tenantId: tenantA,
    finalAttempt,
    tenantVisibleRun: { subject: null },
  });
  const rowOf = async (bullJobId: string) =>
    (
      await selectMany<{ status: string; startedAt: unknown; finishedAt: unknown }>(
        db,
        tenantJobRunsTable,
        { bullJobId },
      )
    )[0];

  test("a retried failure goes back to queued, the final failure is failed", async () => {
    const cb = logger(registry);
    await cb.onJobQueued?.(job, "retry-1", {
      tenantId: tenantA,
      subject: null,
      jobCreatedAtMs: Date.now(),
    });
    await cb.onJobStart?.(job, "retry-1", {
      attempt: 1,
      tenantVisibleRun: { tenantId: tenantA, subject: null },
    });
    expect((await rowOf("retry-1"))?.status).toBe("running");

    await cb.onJobFailed?.(job, "retry-1", "boom", [], finished(false));
    const retrying = await rowOf("retry-1");
    expect(retrying?.status).toBe("queued");
    expect(retrying?.startedAt).toBeNull();

    await cb.onJobStart?.(job, "retry-1", {
      attempt: 2,
      tenantVisibleRun: { tenantId: tenantA, subject: null },
    });
    await cb.onJobFailed?.(job, "retry-1", "boom", [], finished(true));
    const failed = await rowOf("retry-1");
    expect(failed?.status).toBe("failed");
    expect(failed?.finishedAt).not.toBeNull();
  });

  test("a deferred run goes back to queued and leaves no run row behind", async () => {
    const cb = logger(registry);
    const meta = { attempt: 1, tenantVisibleRun: { tenantId: tenantA, subject: null } };
    await cb.onJobQueued?.(job, "defer-1", {
      tenantId: tenantA,
      subject: null,
      jobCreatedAtMs: Date.now(),
    });
    await cb.onJobStart?.(job, "defer-1", meta);
    expect((await rowOf("defer-1"))?.status).toBe("running");
    expect(await selectMany(db, jobRunsTable, { bullJobId: "defer-1" })).toHaveLength(1);

    await cb.onJobDeferred?.(job, "defer-1", meta);
    const deferred = await rowOf("defer-1");
    expect(deferred?.status).toBe("queued");
    expect(deferred?.startedAt).toBeNull();
    expect(await selectMany(db, jobRunsTable, { bullJobId: "defer-1" })).toHaveLength(0);
  });

  test("the same job id queued twice, or queued after it started, stays one row", async () => {
    const cb = logger(registry);
    await cb.onJobQueued?.(job, "dup-1", {
      tenantId: tenantA,
      subject: null,
      jobCreatedAtMs: Date.now(),
    });
    await cb.onJobQueued?.(job, "dup-1", {
      tenantId: tenantA,
      subject: null,
      jobCreatedAtMs: Date.now(),
    });
    expect(await selectMany(db, tenantJobRunsTable, { bullJobId: "dup-1" })).toHaveLength(1);

    await cb.onJobStart?.(job, "dup-1", {
      tenantVisibleRun: { tenantId: tenantA, subject: null },
    });
    await cb.onJobQueued?.(job, "dup-1", {
      tenantId: tenantA,
      subject: null,
      jobCreatedAtMs: Date.now(),
    });
    expect((await rowOf("dup-1"))?.status).toBe("running");
  });

  test("a dropped queued job disappears, a running one does not", async () => {
    const cb = logger(registry);
    await cb.onJobQueued?.(job, "drop-1", {
      tenantId: tenantA,
      subject: null,
      jobCreatedAtMs: Date.now(),
    });
    await cb.onJobDropped?.(job, "drop-1", { tenantId: tenantA });
    expect(await rowOf("drop-1")).toBeUndefined();

    await cb.onJobStart?.(job, "drop-2", {
      tenantVisibleRun: { tenantId: tenantA, subject: null },
    });
    await cb.onJobDropped?.(job, "drop-2", { tenantId: tenantA });
    expect((await rowOf("drop-2"))?.status).toBe("running");
  });

  // BullMQ ids count per queue (api and worker lane both start at 1), so two
  // tenants, or two jobs of one tenant, routinely share a bullJobId.
  describe("the same bullJobId in different tenants or jobs", () => {
    const jobOfA = "app:job:key-probe-a";
    const jobOfB = "app:job:key-probe-b";
    const statusesOf = async (user: SessionUser, jobName: string) =>
      (await runs(user, { jobName })).map((row) => row.status);

    test("each tenant sees only its own status and a foreign row is never overwritten", async () => {
      const cb = logger(registry);
      await cb.onJobQueued?.(jobOfA, "7", {
        tenantId: tenantA,
        subject: null,
        jobCreatedAtMs: Date.now(),
      });
      await cb.onJobQueued?.(jobOfA, "7", {
        tenantId: tenantB,
        subject: null,
        jobCreatedAtMs: Date.now(),
      });

      await cb.onJobStart?.(jobOfA, "7", {
        tenantVisibleRun: { tenantId: tenantA, subject: null },
      });
      expect(await statusesOf(userA, jobOfA)).toEqual(["running"]);
      expect(await statusesOf(userB, jobOfA)).toEqual(["queued"]);

      await cb.onJobComplete?.(jobOfA, "7", 5, [], {
        tenantId: tenantA,
        finalAttempt: true,
        tenantVisibleRun: { subject: null },
      });
      expect(await statusesOf(userA, jobOfA)).toEqual(["completed"]);
      expect(await statusesOf(userB, jobOfA)).toEqual(["queued"]);

      await cb.onJobDropped?.(jobOfA, "7", { tenantId: tenantA });
      expect(await statusesOf(userB, jobOfA)).toEqual(["queued"]);
    });

    test("two jobs of one tenant with the same id keep separate rows", async () => {
      const cb = logger(registry);
      await cb.onJobQueued?.(jobOfA, "8", {
        tenantId: tenantA,
        subject: null,
        jobCreatedAtMs: Date.now(),
      });
      await cb.onJobQueued?.(jobOfB, "8", {
        tenantId: tenantA,
        subject: null,
        jobCreatedAtMs: Date.now(),
      });
      await cb.onJobStart?.(jobOfB, "8", {
        tenantVisibleRun: { tenantId: tenantA, subject: null },
      });

      expect(await statusesOf(userA, jobOfA)).toEqual(expect.arrayContaining(["queued"]));
      expect(await statusesOf(userA, jobOfB)).toEqual(["running"]);
    });
  });

  test("an id reused after a Redis reset replaces the old finished row, a job's own fast finish stays", async () => {
    const cb = logger(registry);
    const reusedJob = "app:job:key-probe-reset";
    const done = {
      tenantId: tenantA,
      finalAttempt: true,
      tenantVisibleRun: { subject: null },
    };
    await cb.onJobQueued?.(reusedJob, "1", {
      tenantId: tenantA,
      subject: null,
      jobCreatedAtMs: Date.now(),
    });
    await cb.onJobStart?.(reusedJob, "1", {
      tenantVisibleRun: { tenantId: tenantA, subject: null },
    });
    await cb.onJobComplete?.(reusedJob, "1", 5, [], done);
    const finishedRows = await selectMany<{ status: string }>(db, tenantJobRunsTable, {
      bullJobId: "1",
      jobName: reusedJob,
    });
    expect(finishedRows.map((row) => row.status)).toEqual(["completed"]);

    // The new BullMQ job is created after the old row was queued.
    await cb.onJobQueued?.(reusedJob, "1", {
      tenantId: tenantA,
      subject: null,
      jobCreatedAtMs: Date.now() + 1_000,
    });
    const requeued = await selectMany<{ status: string; jobName: string }>(db, tenantJobRunsTable, {
      bullJobId: "1",
      jobName: reusedJob,
    });
    expect(requeued.map((row) => row.status)).toEqual(["queued"]);

    // A deduplicated add hands back the already finished job: same creation time,
    // so its completed row must survive the re-announcement.
    const dedupJob = "app:job:key-probe-dedup";
    const dedupCreatedAtMs = Date.now() - 1_000;
    await cb.onJobQueued?.(dedupJob, "3", {
      tenantId: tenantA,
      subject: null,
      jobCreatedAtMs: dedupCreatedAtMs,
    });
    await cb.onJobStart?.(dedupJob, "3", {
      tenantVisibleRun: { tenantId: tenantA, subject: null },
    });
    await cb.onJobComplete?.(dedupJob, "3", 5, [], done);
    await cb.onJobQueued?.(dedupJob, "3", {
      tenantId: tenantA,
      subject: null,
      jobCreatedAtMs: dedupCreatedAtMs,
    });
    const deduped = await selectMany<{ status: string }>(db, tenantJobRunsTable, {
      bullJobId: "3",
      jobName: dedupJob,
    });
    expect(deduped.map((row) => row.status)).toEqual(["completed"]);

    // Worker finished before the enqueue hook ran: no queued row exists yet.
    const racedJob = "app:job:key-probe-raced";
    await cb.onJobStart?.(racedJob, "2", {
      tenantVisibleRun: { tenantId: tenantA, subject: null },
    });
    await cb.onJobComplete?.(racedJob, "2", 5, [], done);
    await cb.onJobQueued?.(racedJob, "2", {
      tenantId: tenantA,
      subject: null,
      jobCreatedAtMs: Date.now(),
    });
    const raced = await selectMany<{ status: string }>(db, tenantJobRunsTable, {
      bullJobId: "2",
      jobName: racedJob,
    });
    expect(raced.map((row) => row.status)).toEqual(["completed"]);
  });
});

describe("tenant run state housekeeping", () => {
  const hoursAgo = (hours: number) => Temporal.Now.instant().subtract({ hours });
  const seed = (
    bullJobId: string,
    status: "queued" | "running" | "completed" | "failed",
    hours: number,
  ) =>
    insertOne(db, tenantJobRunsTable, {
      tenantId: tenantA,
      jobName: "app:job:housekeeping",
      subject: null,
      bullJobId,
      status,
      queuedAt: hoursAgo(hours),
      startedAt: status === "queued" ? null : hoursAgo(hours),
      updatedAt: hoursAgo(hours),
    });
  const statusOf = async (bullJobId: string) =>
    (await selectMany<{ status: string }>(db, tenantJobRunsTable, { bullJobId }))[0]?.status;

  test("the stale sweep fails old running rows and drops queued rows older than the retention window", async () => {
    await seed("sweep-running-old", "running", 48);
    await seed("sweep-running-new", "running", 1);
    await seed("sweep-queued-lost", "queued", 24 * 40);
    await seed("sweep-queued-waiting", "queued", 48);
    await seed("sweep-queued-new", "queued", 1);
    await seed("sweep-completed-old", "completed", 48);

    await markStaleJobRunsFailed(db, 24, 30);

    expect(await statusOf("sweep-running-old")).toBe("failed");
    expect(await statusOf("sweep-running-new")).toBe("running");
    expect(await statusOf("sweep-queued-lost")).toBeUndefined();
    expect(await statusOf("sweep-queued-waiting")).toBe("queued");
    expect(await statusOf("sweep-queued-new")).toBe("queued");
    expect(await statusOf("sweep-completed-old")).toBe("completed");
  });

  test("retention purges old finished rows only", async () => {
    await seed("ret-completed-old", "completed", 24 * 40);
    await seed("ret-failed-old", "failed", 24 * 40);
    await seed("ret-completed-new", "completed", 24);
    await seed("ret-running-old", "running", 24 * 40);

    await deleteStaleJobRuns(db, 30);

    expect(await statusOf("ret-completed-old")).toBeUndefined();
    expect(await statusOf("ret-failed-old")).toBeUndefined();
    expect(await statusOf("ret-completed-new")).toBe("completed");
    expect(await statusOf("ret-running-old")).toBe("running");
  });

  test("the sweep and the retention name the tenants whose rows they removed", async () => {
    await seed("signal-queued-lost", "queued", 24 * 40);
    await seed("signal-completed-old", "completed", 24 * 40);

    const swept = await markStaleJobRunsFailed(db, 24, 30);
    const purged = await deleteStaleJobRuns(db, 30);

    expect(swept.changedTenantIds).toEqual([tenantA]);
    expect(purged.runTenantIds).toEqual([tenantA]);
  });

  test("nothing removed means no tenant to signal", async () => {
    await markStaleJobRunsFailed(db, 24, 30);
    await deleteStaleJobRuns(db, 30);

    const swept = await markStaleJobRunsFailed(db, 24, 30);
    const purged = await deleteStaleJobRuns(db, 30);

    expect(swept.changedTenantIds).toEqual([]);
    expect(purged.runTenantIds).toEqual([]);
    expect(purged.failureTenantIds).toEqual([]);
  });
});

describe("live signals of the tenant run logger", () => {
  function recordingLogger() {
    const signals: string[] = [];
    const liveSources: LiveSources = {
      changed: async (sourceName) => {
        signals.push(sourceName);
      },
    };
    const logger = createJobRunLogger({
      db,
      liveSources,
      registry: createRegistry([appFeature, createJobsFeature()]),
    });
    return { logger, signals };
  }

  test("a successful run with no failure record to clear signals no failure list", async () => {
    const { logger, signals } = recordingLogger();
    const jobName = "app:job:signal-clean";
    await logger.onJobComplete?.(jobName, "clean-1", 1, [], {
      tenantId: tenantA,
      finalAttempt: true,
      tenantVisible: { subject: null, messageKey: null },
    });
    expect(signals).not.toContain(TENANT_JOB_FAILURE_SOURCE);
  });

  test("a successful run that clears a failure record signals the failure list", async () => {
    const { logger, signals } = recordingLogger();
    const jobName = "app:job:signal-recovered";
    await logger.onJobFailed?.(jobName, "recover-1", "boom", [], {
      tenantId: tenantA,
      finalAttempt: true,
      tenantVisible: { subject: null, messageKey: "app:errors.generationFailed" },
    });
    signals.length = 0;
    await logger.onJobComplete?.(jobName, "recover-2", 1, [], {
      tenantId: tenantA,
      finalAttempt: true,
      tenantVisible: { subject: null, messageKey: null },
    });
    expect(signals).toContain(TENANT_JOB_FAILURE_SOURCE);
  });

  test("dropping a job id without a queued row signals no run list", async () => {
    const { logger, signals } = recordingLogger();
    await logger.onJobDropped?.("app:job:signal-drop", "unknown-1", { tenantId: tenantA });
    expect(signals).not.toContain(TENANT_JOB_RUN_SOURCE);
  });
});

describe("tenant run outcome under concurrency", () => {
  test("two runs of one subject finishing at the same time leave one finished row", async () => {
    const logger = createJobRunLogger({
      db,
      registry: createRegistry([appFeature, createJobsFeature()]),
    });
    const jobName = "app:job:generate-texts";
    const subjects = Array.from({ length: 8 }, (_, i) =>
      serializeJobSubject({ campaignId: `race-${i}` }),
    );
    const { onJobComplete } = logger;
    if (onJobComplete === undefined) throw new Error("job run logger has no onJobComplete");
    const complete = async (bullJobId: string, subject: string): Promise<void> => {
      await onJobComplete(jobName, bullJobId, 1, [], {
        tenantId: tenantA,
        finalAttempt: true,
        tenantVisibleRun: { subject },
      });
    };

    await Promise.all(
      subjects.flatMap((subject, i) => [
        complete(`race-a-${i}`, subject),
        complete(`race-b-${i}`, subject),
      ]),
    );

    for (const subject of subjects) {
      expect(await selectMany(db, tenantJobRunsTable, { tenantId: tenantA, subject })).toHaveLength(
        1,
      );
    }
  });

  test("the run that finishes later in lock order keeps the row, with the later finishedAt", async () => {
    const logger = createJobRunLogger({
      db,
      registry: createRegistry([appFeature, createJobsFeature()]),
    });
    const { onJobComplete, onJobFailed } = logger;
    if (onJobComplete === undefined || onJobFailed === undefined) {
      throw new Error("job run logger has no finish callbacks");
    }
    const jobName = "app:job:generate-texts";
    const subject = serializeJobSubject({ campaignId: "order-1" });
    const outcome = { tenantId: tenantA, finalAttempt: true, tenantVisibleRun: { subject } };

    await onJobComplete(jobName, "order-a", 1, [], outcome);
    const [first] = await selectMany<StoredRunRow>(db, tenantJobRunsTable, {
      tenantId: tenantA,
      subject,
    });
    await onJobFailed(jobName, "order-b", "boom", [], outcome);
    const rows = await selectMany<StoredRunRow>(db, tenantJobRunsTable, {
      tenantId: tenantA,
      subject,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("failed");
    expect(rows[0]?.bullJobId).toBe("order-b");
    expect(
      Temporal.Instant.compare(
        rows[0]?.finishedAt ?? Temporal.Instant.fromEpochMilliseconds(0),
        first?.finishedAt ?? Temporal.Now.instant(),
      ),
    ).toBeGreaterThanOrEqual(0);
  });
});

describe("jobs:query:tenant-runs read access for app roles", () => {
  const member = createTestUser({ id: 7, tenantId: tenantA, roles: ["PropertyManager"] });

  async function queryAs(readRoles: readonly string[] | undefined): Promise<Response> {
    const registry = createRegistry([
      appFeature,
      createJobsFeature(readRoles ? { readRoles } : {}),
    ]);
    const server = buildServer({ registry, context: { db, registry }, jwtSecret: JWT_SECRET });
    const token = await server.jwt.sign(member);
    return server.app.request("/api/query", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        type: JobQueries.tenantRuns,
        payload: { jobName: "app:job:role-read" },
      }),
    });
  }

  beforeAll(async () => {
    for (const tenantId of [tenantA, tenantB]) {
      await insertOne(db, tenantJobRunsTable, {
        tenantId,
        jobName: "app:job:role-read",
        subject: null,
        bullJobId: `role-read-${tenantId}`,
        status: "completed",
        queuedAt: Temporal.Now.instant(),
        startedAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
      });
    }
  });

  test("a member with only a configured app role reads the own tenant, not another one", async () => {
    const res = await queryAs(["PropertyManager"]);
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data.rows).toHaveLength(1);
  });

  test("without readRoles the same member is denied", async () => {
    const res = await queryAs(undefined);
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("access_denied");
  });
});
