// runExportJobs worker integration test.
//
// Exercises the worker pipeline end to end with the in-memory storage provider:
//
//   1. Happy path: pending job → worker claims → bundle built → ZIP written to
//      storage → job=done with downloadStorageKey, expiresAt, and bytesWritten
//   2. ZIP is extractable with Info-ZIP and contains the bundle
//   3. Stale detection: running job past its TTL → failed
//   4. Worker throw: failing hook → job=failed with errorMessage
//   5. Storage cleanup: done job past expiresAt+grace → downloadStorageKey is
//      nulled and the storage key is deleted
//   6. Idempotency: two runs do not reprocess done/failed jobs

import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asRawClient, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createInMemoryFileProvider,
  type FileStorageProvider,
} from "@cosmicdrift/kumiko-framework/files";
import type { MetricsHandle } from "@cosmicdrift/kumiko-framework/observability";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  resetTestTables,
  seedRow,
  seedRowViaEventStore,
  setupTestStackForSuite,
  updateRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { tenantComplianceProfileTable } from "../../compliance-profiles/index.ts";
import { tenantMembershipEntity, tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { createUserFeature, USER_STATUS, userEntity, userTable } from "../../user/index.ts";
import {
  EXPORT_CLEANUP_BACKLOG_AGE_METRIC,
  EXPORT_CLEANUP_LAST_RUN_TIMESTAMP_METRIC,
} from "../export-storage-cleanup.ts";
import { type RunExportJobsArgs, runExportJobs } from "../run-export-jobs.ts";
import { exportDownloadTokensTable } from "../schema/download-token.ts";
import { EXPORT_JOB_STATUS, exportJobsTable } from "../schema/export-job.ts";
import { hashDownloadToken } from "../token-helpers.ts";
import { changeExportJob } from "./export-job-writes.ts";

let providerPerTenant: Map<string, ReturnType<typeof createInMemoryFileProvider>>;

const tenantA = testTenantId(1);
const aliceUser = createTestUser({ id: 42, tenantId: tenantA, roles: ["Member"] });

const stack = setupTestStackForSuite(() => ({
  features: [createUserFeature(), ...userDataRightsFeatures()],
}));

beforeAll(async () => {
  // runUserExport iterates the user's memberships across tenants.
  await unsafeCreateEntityTable(stack.db, tenantMembershipEntity);
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    exportDownloadTokensTable,
    exportJobsTable,
    userTable,
    eventsTable,
    tenantComplianceProfileTable,
    tenantMembershipsTable,
  ]);
  providerPerTenant = new Map();

  // The worker notification callback reads the email through lookupUserEmail.
  await seedUser(aliceUser, "alice@example.com", "Alice");
});

async function seedUser(user: typeof aliceUser, email: string, displayName: string) {
  await seedRowViaEventStore(stack.db, userTable, {
    id: String(user.id),
    email,
    passwordHash: "hashed",
    displayName,
    locale: "de",
    emailVerified: true,
    roles: '["Member"]',
    status: USER_STATUS.Active,
  });
}

// request-export allows one open job per user, so a second job needs a second user.
async function seedBob(id: number, email = "bob@example.com") {
  const bobUser = createTestUser({ id, tenantId: tenantA, roles: ["Member"] });
  await seedUser(bobUser, email, "Bob");
  return bobUser;
}

const NOW = () => getTemporal().Now.instant();
const HOUR = 60 * 60 * 1000;
const YEAR = 365 * 24 * HOUR;
const ago = (ms: number) => getTemporal().Instant.fromEpochMilliseconds(Date.now() - ms);
const zipKey = (jobId: string) => `exports/${tenantA}/${jobId}.zip`;

// An empty email makes lookupUserEmail return null.
async function clearAliceEmail(): Promise<void> {
  await updateRowViaEventStore(
    stack.db,
    { table: userTable, entity: userEntity, entityName: "user" },
    { id: String(aliceUser.id) },
    { email: "" },
  );
}

function buildProvider(tenantId: string): Promise<FileStorageProvider> {
  let p = providerPerTenant.get(tenantId);
  if (!p) {
    p = createInMemoryFileProvider();
    providerPerTenant.set(tenantId, p);
  }
  return Promise.resolve(p);
}

function runPass(overrides: Partial<RunExportJobsArgs> = {}) {
  return runExportJobs({
    db: stack.db,
    registry: stack.registry,
    buildStorageProvider: buildProvider,
    now: NOW(),
    ...overrides,
  });
}

// Typed fake for the ctx.meter-backed MetricsHandle: records `set()` calls without a registry.
function createRecordingMetricsHandle(): MetricsHandle & { readonly values: Map<string, number> } {
  const values = new Map<string, number>();
  return {
    values,
    inc: () => {},
    observe: () => {},
    set: (name, value) => {
      values.set(name, value);
    },
  };
}

// Goes through the real handler: a direct INSERT has no event stream, so the worker's
// claim would fail with a version conflict.
async function seedPendingJob(user = aliceUser, target: TestStack = stack): Promise<string> {
  const result = await target.http.writeOk<{ jobId: string }>(
    "user-data-rights:write:request-export",
    {},
    user,
  );
  return result.jobId;
}

// A token row without event stream: the worker's in-place rotation finds no aggregate
// and fails, which deterministically flips the job to failed.
async function seedTokenThatBreaksRotation(jobId: string): Promise<void> {
  const issuedAt = NOW();
  await seedRow(
    stack.db,
    exportDownloadTokensTable,
    {
      tenantId: tenantA,
      jobId,
      tokenHash: "existing-hash",
      issuedAt,
      expiresAt: issuedAt.add({ hours: 7 * 24 }),
      version: 1,
    },
    { projectionOnly: "token row without events makes the worker's token rotation fail" },
  );
}

// Writes the ZIP and points the job at it, as a claimed job that already wrote its bundle.
async function seedJobWithZip(changes: Readonly<Record<string, unknown>>) {
  const jobId = await seedPendingJob();
  const storageKey = zipKey(jobId);
  const provider = await buildProvider(tenantA);
  await provider.write(storageKey, new Uint8Array([1, 2, 3]));
  await changeExportJob(stack.db, jobId, { downloadStorageKey: storageKey, ...changes }, tenantA);
  return { jobId, storageKey, provider };
}

function seedDoneJob(expiredSinceMs: number) {
  const at = ago(expiredSinceMs);
  return seedJobWithZip({
    status: EXPORT_JOB_STATUS.Done,
    startedAt: at,
    completedAt: at,
    expiresAt: at,
  });
}

function providerWithFailingDelete(provider: FileStorageProvider) {
  return async (): Promise<FileStorageProvider> => ({
    ...provider,
    delete: async () => {
      throw new Error("synthetic storage delete failure");
    },
  });
}

async function jobRow(jobId: string, db = stack.db) {
  const [row] = await selectMany<{
    status: string;
    downloadStorageKey: string | null;
    expiresAt: { toString(): string } | null;
    bytesWritten: number | null;
    errorMessage: string | null;
  }>(db, exportJobsTable, { id: jobId });
  return row;
}

function tokenRowsOf(jobId: string) {
  return selectMany<{
    id: string;
    tokenHash: string;
    expiresAt: { toString(): string };
    lastUsedAt: { toString(): string } | null;
    useCount: number | null;
  }>(stack.db, exportDownloadTokensTable, { jobId });
}

async function eventTypes(query: string): Promise<string[]> {
  const events = (await asRawClient(stack.db).unsafe(query)) as unknown as ReadonlyArray<{
    type: string;
  }>;
  return events.map((e) => e.type);
}

// Real decoder roundtrip: extracts the job's ZIP with Info-ZIP unzip.
async function withUnzippedExport(jobId: string, check: (root: string) => Promise<void>) {
  const zipBytes = await (await buildProvider(tenantA)).read(zipKey(jobId));
  const dir = await mkdtemp(join(tmpdir(), "kumiko-export-test-"));
  try {
    const zipPath = join(dir, "out.zip");
    const root = join(dir, "out");
    await writeFile(zipPath, zipBytes);
    await new Promise<void>((resolve, reject) => {
      const proc = spawn("unzip", ["-d", root, zipPath]);
      proc.on("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`unzip exit ${code}`)),
      );
      proc.on("error", reject);
    });
    await check(root);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const readBundle = async (root: string) =>
  JSON.parse(await readFile(join(root, "bundle.json"), "utf8"));

describe("runExportJobs :: happy path", () => {
  test("pending job → worker claims → done with downloadStorageKey + bytesWritten", async () => {
    const jobId = await seedPendingJob();

    const result = await runPass();

    expect(result.completedJobIds).toContain(jobId);
    expect(result.errors).toEqual([]);
    const row = await jobRow(jobId);
    expect(row?.status).toBe(EXPORT_JOB_STATUS.Done);
    expect(row?.downloadStorageKey).toBe(`exports/${tenantA}/${jobId}.zip`);
    expect(row?.expiresAt).not.toBeNull();
    expect(row?.bytesWritten).toBeGreaterThan(0);
    const provider = await buildProvider(tenantA);
    expect(await provider.exists(zipKey(jobId))).toBe(true);
  });

  test("ZIP is actually extractable via Info-ZIP + contains bundle.json", async () => {
    const jobId = await seedPendingJob();

    await runPass();

    await withUnzippedExport(jobId, async (root) => {
      const bundle = await readBundle(root);
      expect(bundle.userId).toBe(aliceUser.id);
      expect(bundle.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });
});

describe("runExportJobs :: per-run tenant cache", () => {
  test("two pending jobs of one tenant build the storage provider once per run", async () => {
    const bobUser = await seedBob(43);
    const jobA = await seedPendingJob();
    const jobB = await seedPendingJob(bobUser);

    let providerBuilds = 0;
    const result = await runPass({
      buildStorageProvider: (tenantId) => {
        providerBuilds++;
        return buildProvider(tenantId);
      },
    });

    expect(result.completedJobIds).toContain(jobA);
    expect(result.completedJobIds).toContain(jobB);
    expect(result.errors).toEqual([]);
    expect(providerBuilds).toBe(1);
  });
});

describe("runExportJobs :: a failing pre-claim check", () => {
  test("a job whose erased check throws is skipped; the next job and the cleanup pass still run", async () => {
    const bobUser = await seedBob(43);
    const brokenJob = await seedPendingJob();
    const healthyJob = await seedPendingJob(bobUser);
    // A user id that is no uuid makes the user-table lookup of the erased check fail in Postgres.
    await changeExportJob(stack.db, brokenJob, { userId: "not-a-uuid" }, tenantA);
    const metrics = createRecordingMetricsHandle();

    const result = await runPass({ metrics });

    expect(result.completedJobIds).toEqual([healthyJob]);
    expect(result.failedJobIds).toEqual([]);
    expect(metrics.values.has(EXPORT_CLEANUP_LAST_RUN_TIMESTAMP_METRIC)).toBe(true);
    expect((await jobRow(brokenJob))?.status).toBe(EXPORT_JOB_STATUS.Pending);
  });
});

describe("runExportJobs :: stale-detection", () => {
  // 45min: the profile default exportStaleTimeoutMinutes = 30 applies without a coarse
  // one-hour pre-filter.
  test.each<[string, number]>([
    ["2h, above the stale timeout", 2 * HOUR],
    ["45min, above the profile default 30min", 45 * 60 * 1000],
  ])("running job started %s ago → failed", async (_age, ageMs) => {
    const jobId = await seedPendingJob();
    await changeExportJob(
      stack.db,
      jobId,
      { status: EXPORT_JOB_STATUS.Running, startedAt: ago(ageMs) },
      tenantA,
    );

    const result = await runPass();

    expect(result.staleFailedJobIds).toContain(jobId);
    const row = await jobRow(jobId);
    expect(row?.status).toBe(EXPORT_JOB_STATUS.Failed);
    expect(row?.errorMessage).toMatch(/stale: worker crashed/i);
  });

  test("running job with startedAt BELOW stale cutoff (1min) remains running", async () => {
    const jobId = await seedPendingJob();
    await changeExportJob(
      stack.db,
      jobId,
      { status: EXPORT_JOB_STATUS.Running, startedAt: ago(60 * 1000) },
      tenantA,
    );

    const result = await runPass();

    expect(result.staleFailedJobIds).not.toContain(jobId);
    expect((await jobRow(jobId))?.status).toBe(EXPORT_JOB_STATUS.Running);
  });

  test("stale job with downloadStorageKey → ZIP cleanup in same pass", async () => {
    // The worker crashed after claim and ZIP write, without marking the job done.
    const { jobId, storageKey, provider } = await seedJobWithZip({
      status: EXPORT_JOB_STATUS.Running,
      startedAt: ago(2 * HOUR),
    });

    const result = await runPass();

    expect(result.staleFailedJobIds).toContain(jobId);
    expect(result.cleanedJobIds).toContain(jobId);
    expect(await provider.exists(storageKey)).toBe(false);
    const row = await jobRow(jobId);
    expect(row?.status).toBe(EXPORT_JOB_STATUS.Failed);
    expect(row?.downloadStorageKey).toBeNull();
  });
});

describe("runExportJobs :: storage-cleanup", () => {
  test("done job with expiresAt+grace in the past → downloadStorageKey null + file deleted", async () => {
    const { jobId, storageKey, provider } = await seedDoneJob(YEAR);

    const result = await runPass();

    expect(result.cleanedJobIds).toContain(jobId);
    expect(await provider.exists(storageKey)).toBe(false);
    const row = await jobRow(jobId);
    expect(row?.status).toBe(EXPORT_JOB_STATUS.Done);
    expect(row?.downloadStorageKey).toBeNull();
  });

  test("done job with fresh expiresAt (1h ago, within grace) remains — buffer zone", async () => {
    const { jobId, storageKey, provider } = await seedDoneJob(HOUR);

    const result = await runPass();

    expect(result.cleanedJobIds).not.toContain(jobId);
    expect(await provider.exists(storageKey)).toBe(true);
  });

  test("storage-delete throw → job remains uncleaned (retry next pass)", async () => {
    const { jobId, storageKey, provider } = await seedDoneJob(YEAR);

    const result = await runPass({ buildStorageProvider: providerWithFailingDelete(provider) });

    expect(result.cleanedJobIds).not.toContain(jobId);
    expect(await provider.exists(storageKey)).toBe(true);
    expect((await jobRow(jobId))?.downloadStorageKey).toBe(storageKey);
  });
});

describe("runExportJobs :: export-cleanup backlog metric", () => {
  test.each<[string, () => ReturnType<typeof seedJobWithZip>]>([
    ["done job with expired TTL", () => seedDoneJob(YEAR)],
    [
      "failed job with orphan ZIP",
      () =>
        seedJobWithZip({
          status: EXPORT_JOB_STATUS.Failed,
          startedAt: ago(YEAR),
          completedAt: ago(YEAR),
        }),
    ],
  ])("%s and failing delete → metric > 0", async (_case, seed) => {
    const { provider } = await seed();
    const metrics = createRecordingMetricsHandle();

    await runPass({ buildStorageProvider: providerWithFailingDelete(provider), metrics });

    expect(metrics.values.get(EXPORT_CLEANUP_BACKLOG_AGE_METRIC)).toBeGreaterThan(0);
  });

  test("done job successfully cleaned → metric is 0", async () => {
    const { jobId } = await seedDoneJob(YEAR);
    const passTime = NOW();
    const metrics = createRecordingMetricsHandle();

    const result = await runPass({ now: passTime, metrics });

    expect(result.cleanedJobIds).toContain(jobId);
    expect(metrics.values.get(EXPORT_CLEANUP_BACKLOG_AGE_METRIC)).toBe(0);
    expect(metrics.values.get(EXPORT_CLEANUP_LAST_RUN_TIMESTAMP_METRIC)).toBe(
      passTime.epochMilliseconds / 1000,
    );
  });
});

describe("runExportJobs :: idempotency", () => {
  test("second run after done is a no-op for the same job", async () => {
    const jobId = await seedPendingJob();

    const first = await runPass();
    expect(first.completedJobIds).toContain(jobId);

    const second = await runPass();
    expect(second.completedJobIds).toEqual([]);
    expect(second.failedJobIds).toEqual([]);
  });
});

describe("runExportJobs :: concurrency", () => {
  test("two parallel runners with 1 pending job → exactly one done, one skipped", async () => {
    // Optimistic locking lets exactly one replica claim the job; the other silently skips it.
    const jobId = await seedPendingJob();

    const [resultA, resultB] = await Promise.all([runPass(), runPass()]);

    const completedAcrossBoth = [...resultA.completedJobIds, ...resultB.completedJobIds];
    expect(completedAcrossBoth.filter((id) => id === jobId)).toHaveLength(1);
    expect([...resultA.failedJobIds, ...resultB.failedJobIds]).toEqual([]);
    const rows = await selectMany<{ status: string; downloadStorageKey: string | null }>(
      stack.db,
      exportJobsTable,
      { id: jobId },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe(EXPORT_JOB_STATUS.Done);
    expect(rows[0]?.downloadStorageKey).toBe(`exports/${tenantA}/${jobId}.zip`);
    const provider = await buildProvider(tenantA);
    expect(await provider.exists(zipKey(jobId))).toBe(true);
  });
});

describe("runExportJobs :: Atom 4a download-tokens", () => {
  test("Worker generates token + hash in DB after done-flip", async () => {
    const jobId = await seedPendingJob();

    const result = await runPass();

    expect(result.completedJobIds).toContain(jobId);
    const plainToken = result.tokenByJobId.get(jobId);
    expect(plainToken).toBeDefined();
    expect(plainToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const tokenRows = await tokenRowsOf(jobId);
    expect(tokenRows).toHaveLength(1);
    expect(tokenRows[0]?.tokenHash).toBe(await hashDownloadToken(plainToken as string));
    expect(tokenRows[0]?.lastUsedAt).toBeNull();
    // Initialized to 0 so incrementing it requires no COALESCE.
    expect(tokenRows[0]?.useCount).toBe(0);
    // Denormalized: the token expires with its job.
    const job = await jobRow(jobId);
    expect(tokenRows[0]?.expiresAt.toString()).toBe(job?.expiresAt?.toString());
  });

  test("ES via crud.create — Token-Created-Event in kumiko_events", async () => {
    // Event sourcing instead of a direct INSERT, so notification hooks see the event.
    await seedPendingJob();
    await runPass();

    const types = await eventTypes(
      `SELECT type FROM kumiko_events WHERE type LIKE 'export-download-token.%'`,
    );
    expect(types).toContain("export-download-token.created");
  });

  test("Worker idempotency: 2× run done job → no second token (UNIQUE jobId)", async () => {
    const jobId = await seedPendingJob();
    await runPass();

    const second = await runPass();

    expect(second.completedJobIds).toEqual([]);
    expect(second.tokenByJobId.size).toBe(0);
    expect(await tokenRowsOf(jobId)).toHaveLength(1);
  });

  test("Re-Run: job returned to pending → token rotated in place, no second created event", async () => {
    const jobId = await seedPendingJob();
    const first = await runPass();
    const firstPlain = first.tokenByJobId.get(jobId);
    expect(firstPlain).toBeDefined();
    const [tokenBefore] = await tokenRowsOf(jobId);

    // Operator recovery after an email failure flips only the job back to pending; a second
    // token aggregate would make projection rebuilds collide with the one_per_job index.
    await changeExportJob(stack.db, jobId, { status: EXPORT_JOB_STATUS.Pending }, tenantA);
    const second = await runPass();

    expect(second.completedJobIds).toContain(jobId);
    const secondPlain = second.tokenByJobId.get(jobId);
    expect(secondPlain).toBeDefined();
    expect(secondPlain).not.toBe(firstPlain);
    const tokenRows = await tokenRowsOf(jobId);
    expect(tokenRows).toHaveLength(1);
    expect(tokenRows[0]?.id).toBe(tokenBefore?.id as string);
    expect(tokenRows[0]?.tokenHash).toBe(await hashDownloadToken(secondPlain as string));
    expect(tokenRows[0]?.useCount).toBe(0);
    expect(tokenRows[0]?.lastUsedAt).toBeNull();
    const types = await eventTypes(
      `SELECT type FROM kumiko_events WHERE aggregate_type = 'export-download-token'`,
    );
    expect(types.filter((type) => type === "export-download-token.created")).toHaveLength(1);
    expect(types).toContain("export-download-token.updated");
  });

  test("no pending job: no token is generated", async () => {
    const result = await runPass();

    expect(result.completedJobIds).toEqual([]);
    expect(result.tokenByJobId.size).toBe(0);
    expect(await selectMany(stack.db, exportDownloadTokensTable)).toHaveLength(0);
  });

  test("failed token rotation → job=failed (not done) — sequencing pin", async () => {
    // The token is rotated before the job is marked done, so a failed rotation never
    // commits done first and reverts it later.
    const jobId = await seedPendingJob();
    await seedTokenThatBreaksRotation(jobId);

    const result = await runPass();

    expect(result.completedJobIds).not.toContain(jobId);
    expect(result.failedJobIds).toContain(jobId);
    const row = await jobRow(jobId);
    expect(row?.status).toBe(EXPORT_JOB_STATUS.Failed);
    expect(row?.errorMessage).toMatch(/Token-Creation failed/);
  });

  test("failed job: sendExportFailedEmail is called with errorMessage + userEmail", async () => {
    const jobId = await seedPendingJob();
    await seedTokenThatBreaksRotation(jobId);
    const sentEmails: object[] = [];

    const result = await runPass({
      sendExportFailedEmail: async (args) => {
        sentEmails.push(args);
      },
    });

    expect(result.failedJobIds).toContain(jobId);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]).toMatchObject({
      userId: String(aliceUser.id),
      userEmail: "alice@example.com",
      jobId,
      errorMessage: expect.stringMatching(/Token-Creation failed/),
    });
  });

  test("failed job without callback: no email, worker run succeeded", async () => {
    const jobId = await seedPendingJob();
    await seedTokenThatBreaksRotation(jobId);

    const result = await runPass();

    expect(result.failedJobIds).toContain(jobId);
  });

  test("failed job, sendExportFailedEmail throw is caught (best-effort, no batch abort)", async () => {
    const bobUser = await seedBob(8, "bob-failed@example.com");
    const jobAId = await seedPendingJob();
    const jobBId = await seedPendingJob(bobUser);
    for (const jobId of [jobAId, jobBId]) {
      await seedTokenThatBreaksRotation(jobId);
    }
    const calls: string[] = [];
    // The warn is pinned: a fully silent swallow would pass every other assertion.
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});

    const result = await runPass({
      sendExportFailedEmail: async (args) => {
        calls.push(args.jobId);
        if (args.jobId === jobAId) {
          throw new Error("synthetic email transport failure for job A");
        }
      },
    });

    expect(result.failedJobIds).toEqual(expect.arrayContaining([jobAId, jobBId]));
    expect(calls.sort()).toEqual([jobAId, jobBId].sort());
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  test("failed job, user without email → sendExportFailedEmail skipped (no throw)", async () => {
    await clearAliceEmail();
    const jobId = await seedPendingJob();
    await seedTokenThatBreaksRotation(jobId);
    let callbackInvoked = false;

    const result = await runPass({
      sendExportFailedEmail: async () => {
        callbackInvoked = true;
      },
    });

    expect(result.failedJobIds).toContain(jobId);
    expect(callbackInvoked).toBe(false);
  });

  test("failed job with downloadStorageKey → ZIP is removed during the cleanup pass (orphan fix)", async () => {
    // Failed jobs keep the key set during the claim; cleanup deletes without a grace period.
    const { jobId, storageKey, provider } = await seedJobWithZip({
      status: EXPORT_JOB_STATUS.Failed,
      errorMessage: "synthetic crash mid-run",
    });

    const result = await runPass();

    expect(result.cleanedJobIds).toContain(jobId);
    expect(await provider.exists(storageKey)).toBe(false);
    expect((await jobRow(jobId))?.downloadStorageKey).toBeNull();
  });
});

describe("runExportJobs :: Atom 3c file-binaries", () => {
  let providerCallsByTenant: Map<string, number>;
  let localStack: TestStack;
  // Mutable so the malicious-filename test can vary the name without rebuilding the stack.
  let currentTestFileName = "report.pdf";

  function spiedBuildProvider(tenantId: string): Promise<FileStorageProvider> {
    providerCallsByTenant.set(tenantId, (providerCallsByTenant.get(tenantId) ?? 0) + 1);
    return buildProvider(tenantId);
  }

  // The fixture returns fileRefs from a user-data export hook, avoiding the defaults
  // feature and its file-foundation/files dependencies.
  beforeAll(async () => {
    const { defineFeature, EXT_USER_DATA } = await import("@cosmicdrift/kumiko-framework/engine");
    const testFileExporter = defineFeature("test-file-exporter", (r) => {
      r.applyExtension({
        name: EXT_USER_DATA,
        entity: "test-file",
        export: async (ctx: { tenantId: string; userId: string }) => ({
          entity: "test-file",
          rows: [{ id: "f1", name: currentTestFileName }],
          fileRefs: [
            {
              fileRefId: "f1",
              storageKey: `${ctx.tenantId}/test-file/f1.pdf`,
              fileName: currentTestFileName,
            },
          ],
        }),
        // Required no-op: the V2 boot gate rejects export-without-erase.
        delete: async () => {},
      });
    });

    localStack = await setupTestStack({
      features: [createUserFeature(), ...userDataRightsFeatures(), testFileExporter],
    });
    await unsafeCreateEntityTable(localStack.db, tenantMembershipEntity);
  });

  afterAll(async () => {
    if (localStack) await localStack.cleanup();
  });

  beforeEach(async () => {
    providerCallsByTenant = new Map();
    if (!localStack) return;
    await resetTestTables(localStack.db, [
      exportDownloadTokensTable,
      exportJobsTable,
      eventsTable,
      tenantComplianceProfileTable,
      tenantMembershipsTable,
    ]);
    currentTestFileName = "report.pdf";
  });

  async function seedMembership(tenantId: string) {
    await seedRowViaEventStore(localStack.db, tenantMembershipsTable, {
      tenantId,
      userId: String(aliceUser.id),
      roles: "[]",
    });
  }

  async function seedFileBytes(tenantId: string, bytes: number[]) {
    const provider = await buildProvider(tenantId);
    await provider.write(`${tenantId}/test-file/f1.pdf`, new Uint8Array(bytes));
  }

  function runLocalPass() {
    return runPass({
      db: localStack.db,
      registry: localStack.registry,
      buildStorageProvider: spiedBuildProvider,
    });
  }

  test("happy: 1 fileRef in 1 Tenant → ZIP enthaelt file-bytes unter zipPath", async () => {
    await seedMembership(tenantA);
    await seedFileBytes(tenantA, [1, 2, 3, 4, 5]);
    const jobId = await seedPendingJob(aliceUser, localStack);

    const result = await runLocalPass();

    expect(result.completedJobIds).toContain(jobId);
    expect(result.errors).toEqual([]);
    await withUnzippedExport(jobId, async (root) => {
      const bundle = await readBundle(root);
      expect(bundle.fileRefs).toHaveLength(1);
      const expectedZipPath = `files/${tenantA}/f1-report.pdf`;
      expect(bundle.fileRefs[0].zipPath).toBe(expectedZipPath);
      const fileBytes = await readFile(join(root, expectedZipPath));
      expect(Array.from(fileBytes)).toEqual([1, 2, 3, 4, 5]);
    });
  });

  test("multi-tenant: fileRefs from 2 tenants → 2 separate Provider builds (cache-invariant)", async () => {
    const tenantB = testTenantId(2);
    await seedMembership(tenantA);
    await seedMembership(tenantB);
    await seedFileBytes(tenantA, [10]);
    await seedFileBytes(tenantB, [20]);
    const jobId = await seedPendingJob(aliceUser, localStack);

    const result = await runLocalPass();

    expect(result.completedJobIds).toContain(jobId);
    // tenantA's provider serves the output write and its fileRef read, both from the cache.
    expect(providerCallsByTenant.get(tenantA)).toBe(1);
    expect(providerCallsByTenant.get(tenantB)).toBe(1);
  });

  test("missing file: storage key does not exist → job=failed with clear error", async () => {
    // No seedFileBytes: readStream throws on the first chunk pull.
    await seedMembership(tenantA);
    const jobId = await seedPendingJob(aliceUser, localStack);

    const result = await runLocalPass();

    expect(result.completedJobIds).not.toContain(jobId);
    expect(result.failedJobIds).toContain(jobId);
    expect(result.errors[0]?.message).toMatch(/in-memory file not found/);
    const row = await jobRow(jobId, localStack.db);
    expect(row?.status).toBe(EXPORT_JOB_STATUS.Failed);
    expect(row?.errorMessage).toMatch(/in-memory file not found/);
  });

  test("malicious filename: '../../etc/passwd' remains in the ZIP root (defense-in-depth e2e)", async () => {
    currentTestFileName = "../../etc/passwd";
    await seedMembership(tenantA);
    await seedFileBytes(tenantA, [0xde, 0xad, 0xbe, 0xef]);
    const jobId = await seedPendingJob(aliceUser, localStack);

    const result = await runLocalPass();

    expect(result.completedJobIds).toContain(jobId);
    await withUnzippedExport(jobId, async (root) => {
      const bundle = await readBundle(root);
      expect(bundle.fileRefs[0].zipPath).not.toContain("..");
      expect(bundle.fileRefs[0].zipPath).toMatch(/^files\//);
      // unzip only warns about a traversing entry, so check outside the extraction dir.
      const escapedFile = join(root, "..", "..", "etc", "passwd");
      const { access } = await import("node:fs/promises");
      await expect(access(escapedFile)).rejects.toThrow();
      const fileBytes = await readFile(join(root, bundle.fileRefs[0].zipPath));
      expect(Array.from(fileBytes)).toEqual([0xde, 0xad, 0xbe, 0xef]);
    });
  });
});

describe("runExportJobs :: Atom 5 notification-callbacks", () => {
  const downloadUrlBase = "https://app.example.com/user-export/by-token";

  test("done job: sendExportReadyEmail is called with downloadUrl + userEmail", async () => {
    const jobId = await seedPendingJob();
    const sentEmails: { downloadUrl: string }[] = [];

    const result = await runPass({
      sendExportReadyEmail: async (args) => {
        sentEmails.push(args);
      },
      appExportDownloadUrl: downloadUrlBase,
    });

    expect(result.completedJobIds).toContain(jobId);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]).toMatchObject({
      userId: String(aliceUser.id),
      userEmail: "alice@example.com",
      jobId,
    });
    expect(sentEmails[0]?.downloadUrl).toMatch(
      /^https:\/\/app\.example\.com\/user-export\/by-token#token=[A-Za-z0-9_%-]+$/,
    );
    const plainFromResult = result.tokenByJobId.get(jobId);
    expect(plainFromResult).toBeDefined();
    expect(sentEmails[0]?.downloadUrl).toContain(encodeURIComponent(plainFromResult ?? ""));
  });

  test("done job without callback: no email, worker run succeeded", async () => {
    const jobId = await seedPendingJob();

    const result = await runPass();

    expect(result.completedJobIds).toContain(jobId);
  });

  test("done job with callback but without appExportDownloadUrl → throw bubbles to r.job", async () => {
    await seedPendingJob();

    await expect(runPass({ sendExportReadyEmail: async () => {} })).rejects.toThrow(
      /appExportDownloadUrl is missing/,
    );
  });

  test("user without email → callback skipped + console.warn (no throw)", async () => {
    await clearAliceEmail();
    const jobId = await seedPendingJob();
    let callbackInvoked = false;

    await runPass({
      sendExportReadyEmail: async () => {
        callbackInvoked = true;
      },
      appExportDownloadUrl: "https://app/user-export/by-token",
    });

    expect(callbackInvoked).toBe(false);
    // Notification is best-effort, so the job stays done.
    expect((await jobRow(jobId))?.status).toBe("done");
  });

  test("best-effort: callback throws for Job A does NOT kill batch — Job B still processed", async () => {
    // Job A is already committed as done, so without continuation B's mail would be lost silently.
    const bobUser = await seedBob(7);
    const jobAId = await seedPendingJob();
    const jobBId = await seedPendingJob(bobUser);
    const calls: string[] = [];

    const result = await runPass({
      sendExportReadyEmail: async (sentArgs) => {
        calls.push(sentArgs.jobId);
        if (sentArgs.jobId === jobAId) {
          throw new Error("synthetic email transport failure for job A");
        }
      },
      appExportDownloadUrl: downloadUrlBase,
    });

    expect(result.completedJobIds).toContain(jobAId);
    expect(result.completedJobIds).toContain(jobBId);
    expect(calls.sort()).toEqual([jobAId, jobBId].sort());
    const rows = await selectMany<{ id: string; status: string }>(stack.db, exportJobsTable, {});
    const filteredRows = rows.filter((r) => r.id === jobAId || r.id === jobBId);
    expect(filteredRows).toHaveLength(2);
    expect(filteredRows.every((r) => r.status === "done")).toBe(true);
  });
});
