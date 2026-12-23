// PII on the jobs run-logger, direct-write path:
// run-started payload can carry arbitrary user data and is written straight
// into jobRunsTable (no event store or event-PII catalog: the jobRun
// r.defineEvent registrations were removed). With a KMS active the stored row
// carries ciphertext under the triggering user's DEK; erasing that key
// makes the payload unreadable ([[erased]]) without touching the row.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  decryptPiiFieldValues,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { fetchOne, selectMany, sql } from "@cosmicdrift/kumiko-framework/db";
import {
  createRegistry,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  resetPiiSubjectKmsForTests,
  resetTestTables,
  seedRow,
  setupTestStackForSuite,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  createTestRedis,
  type TestDb,
  type TestRedis,
  testRunQueueNamePrefix,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { markStaleJobRunsFailed, STALE_JOB_RUN_ERROR } from "../db/queries/stale-run-sweep.ts";
import { createJobsFeature } from "../feature.ts";
import { createJobRunLogger } from "../job-run-logger.ts";
import { jobRunLogsTable, jobRunsTable } from "../job-run-table.ts";
import { tenantJobRunsTable } from "../tenant-job-run-table.ts";
import { JobHandlers, JobQueries } from "../web/constants.ts";

let testDb: TestDb;
let testRedis: TestRedis;
let logger: ReturnType<typeof createJobRunLogger>;
let kms: InMemoryKmsAdapter;

class CountingKmsAdapter extends InMemoryKmsAdapter {
  getKeyCalls = 0;

  override getKey(subject: SubjectId): ReturnType<InMemoryKmsAdapter["getKey"]> {
    this.getKeyCalls += 1;
    return super.getKey(subject);
  }
}

const USER_ID = "u-pii-9";
const SYSTEM_TENANT_SUBJECT = `tenant:${SYSTEM_TENANT_ID}`;
const SECRET_PAYLOAD = JSON.stringify({ iban: "DE89370400440532013000" });
const EXPORT_JOB = "app:job:export";
const CRON_JOB = "app:job:cron-sweep";

type Row = Record<string, unknown> | null | undefined;
type RunData = { triggeredById?: string; payload?: string; attempt?: number };
type JobRunLogger = ReturnType<typeof createJobRunLogger>;

const BY_USER = { triggeredById: USER_ID };
const BY_USER_WITH_PAYLOAD = { triggeredById: USER_ID, payload: SECRET_PAYLOAD };

const startRun = (bullJobId: string, data: RunData, jobName = EXPORT_JOB) =>
  logger.onJobStart?.(jobName, bullJobId, data);

const logLine = (message: string, level: "info" | "error" = "info") => ({
  level,
  message,
  timestamp: Temporal.Now.instant(),
});

const runRow = (bullJobId: string, db = testDb.db) => fetchOne(db, jobRunsTable, { bullJobId });

async function logsOf(bullJobId: string, db = testDb.db) {
  const row = await runRow(bullJobId, db);
  return selectMany(db, jobRunLogsTable, { runId: String(row?.["id"]) });
}

async function decryptField(row: Row, field: "payload" | "message" | "error"): Promise<unknown> {
  const back = await decryptPiiFieldValues({ [field]: row?.[field] }, [field], kms, {
    requestId: "t",
  });
  return back[field];
}

function expectEncryptedUnder(value: unknown, subject: string): void {
  expect(isPiiCiphertext(value)).toBe(true);
  expect(String(value)).toContain(subject);
}

const eraseUserKey = () => kms.eraseKey({ kind: "user", userId: USER_ID });

beforeAll(async () => {
  testDb = await createTestDb();
  testRedis = await createTestRedis();
  const registry = createRegistry([createJobsFeature()]);
  await unsafePushTables(testDb.db, { jobRunsTable, jobRunLogsTable, tenantJobRunsTable });
  logger = createJobRunLogger({ db: testDb.db, registry });
});

afterAll(async () => {
  await testDb.cleanup();
  await testRedis.cleanup();
});

beforeEach(async () => {
  await resetTestTables(testDb.db, [eventsTable, jobRunsTable, jobRunLogsTable]);
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
});

describe("jobs run-started payload under KMS", () => {
  test("stored row carries ciphertext payload, plaintext triggeredById — no event-store write", async () => {
    await startRun("bull-1", { ...BY_USER_WITH_PAYLOAD, attempt: 1 });

    const row = await runRow("bull-1");
    expectEncryptedUnder(row?.["payload"], `user:${USER_ID}`);
    expect(row?.["triggeredById"]).toBe(USER_ID);
    expect(await decryptField(row, "payload")).toBe(SECRET_PAYLOAD);

    const events = await selectMany(testDb.db, eventsTable, { aggregateType: "jobRun" });
    expect(events).toHaveLength(0);
  });

  test("erase subject key → row payload decrypts to [[erased]]", async () => {
    await startRun("bull-2", BY_USER_WITH_PAYLOAD);

    const row = await runRow("bull-2");
    expect(isPiiCiphertext(row?.["payload"])).toBe(true);

    await eraseUserKey();
    expect(await decryptField(row, "payload")).toBe(PII_ERASED_SENTINEL);
  });

  // A key already erased by the time a new run starts must not blow up
  // onJobStart — the run row still has to land.
  test("erase subject key BEFORE onJobStart: payload lands as [[erased]] instead of throwing", async () => {
    // eraseKey is a no-op on an unknown subject (InMemoryKmsAdapter's tombstone
    // contract), so a first run has to create the key.
    await startRun("bull-2b", BY_USER_WITH_PAYLOAD);
    await eraseUserKey();

    await startRun("bull-2c", BY_USER_WITH_PAYLOAD);

    expect((await runRow("bull-2c"))?.["payload"]).toBe(PII_ERASED_SENTINEL);
  });

  test("system run (no triggeredById) is encrypted under the system tenant key", async () => {
    await startRun("bull-3", { payload: JSON.stringify({ scope: "all" }) }, CRON_JOB);

    const row = await runRow("bull-3");
    expectEncryptedUnder(row?.["payload"], SYSTEM_TENANT_SUBJECT);
    expect(await decryptField(row, "payload")).toBe(JSON.stringify({ scope: "all" }));
  });

  test("without a KMS the payload stays plaintext (rollout mode)", async () => {
    resetPiiSubjectKmsForTests();
    await startRun("bull-4", BY_USER_WITH_PAYLOAD);

    expect((await runRow("bull-4"))?.["payload"]).toBe(SECRET_PAYLOAD);
  });
});

// store_job_run_logs is the same unmanaged direct-write path as the payload above: log lines are
// batch-inserted straight from the BullMQ callback, with no event-PII catalog to lean on.
describe("jobs run-completed/-failed log messages under KMS", () => {
  const SECRET_LOG = "user export contained iban DE89370400440532013000";

  const completeRun = (bullJobId: string, message = SECRET_LOG, jobName = EXPORT_JOB) =>
    logger.onJobComplete?.(jobName, bullJobId, 5, [logLine(message)]);

  test.each([
    ["onJobComplete", "bull-c1", () => completeRun("bull-c1")],
    [
      "onJobFailed",
      "bull-f1",
      () => logger.onJobFailed?.(EXPORT_JOB, "bull-f1", "boom", [logLine(SECRET_LOG, "error")]),
    ],
  ])("%s: stored log message is ciphertext, decrypts to original", async (_hook, bullId, end) => {
    await startRun(bullId, BY_USER);
    await end();

    const logs = await logsOf(bullId);
    expect(logs).toHaveLength(1);
    expectEncryptedUnder(logs[0]?.["message"], `user:${USER_ID}`);
    expect(await decryptField(logs[0], "message")).toBe(SECRET_LOG);
  });

  test("onJobComplete: 25 log lines are encrypted with one key lookup", async () => {
    const countingKms = new CountingKmsAdapter();
    configurePiiSubjectKms(countingKms);
    await startRun("bull-c-batch", BY_USER_WITH_PAYLOAD);
    countingKms.getKeyCalls = 0;
    const lines = Array.from({ length: 25 }, (_, index) => logLine(`${SECRET_LOG} #${index}`));
    await logger.onJobComplete?.(EXPORT_JOB, "bull-c-batch", 25, lines);

    expect(countingKms.getKeyCalls).toBe(1);
    const logs = await logsOf("bull-c-batch");
    expect(logs).toHaveLength(25);
    expect(logs.every((log) => isPiiCiphertext(log["message"]))).toBe(true);
  });

  test("erase subject key after write → completed log message decrypts to [[erased]]", async () => {
    await startRun("bull-c2", BY_USER);
    await completeRun("bull-c2");
    const logs = await logsOf("bull-c2");

    await eraseUserKey();
    expect(await decryptField(logs[0], "message")).toBe(PII_ERASED_SENTINEL);
  });

  test("system run (no triggeredById) → completed log messages are encrypted under the system tenant key", async () => {
    await startRun("bull-c3", {}, CRON_JOB);
    await completeRun("bull-c3", "plain sweep log", CRON_JOB);
    const logs = await logsOf("bull-c3");
    expectEncryptedUnder(logs[0]?.["message"], SYSTEM_TENANT_SUBJECT);
    expect(await decryptField(logs[0], "message")).toBe("plain sweep log");
  });

  test("without a KMS the completed log message stays plaintext (rollout mode)", async () => {
    await startRun("bull-c4", BY_USER);
    resetPiiSubjectKmsForTests();
    await completeRun("bull-c4");
    expect((await logsOf("bull-c4"))[0]?.["message"]).toBe(SECRET_LOG);
  });

  // encryptLogMessages falls back to the sentinel per line: the status update is already committed,
  // so throwing on KeyErasedError would only lose the log batch.
  test("erase subject key BEFORE onJobComplete: log message lands as [[erased]] instead of throwing", async () => {
    await startRun("bull-c5", BY_USER_WITH_PAYLOAD);
    await eraseUserKey();

    await completeRun("bull-c5");

    expect((await runRow("bull-c5"))?.["status"]).toBe("completed");
    const logs = await logsOf("bull-c5");
    expect(logs).toHaveLength(1);
    expect(logs[0]?.["message"]).toBe(PII_ERASED_SENTINEL);
  });
});

// job-runner.ts pushes the same errorMsg into the log batch and onJobFailed's `error` argument,
// so the `error` column needs the same encryption as the logs.
describe("jobs run-failed error column under KMS", () => {
  const SECRET_ERROR = "export failed for iban DE89370400440532013000";

  const failRun = (bullJobId: string, error = SECRET_ERROR, jobName = EXPORT_JOB) =>
    logger.onJobFailed?.(jobName, bullJobId, error, []);

  test("onJobFailed: stored error column is ciphertext, decrypts to original", async () => {
    await startRun("bull-e1", BY_USER);
    await failRun("bull-e1");

    const row = await runRow("bull-e1");
    expectEncryptedUnder(row?.["error"], `user:${USER_ID}`);
    expect(await decryptField(row, "error")).toBe(SECRET_ERROR);
  });

  test("erase subject key after write → error column decrypts to [[erased]]", async () => {
    await startRun("bull-e2", BY_USER);
    await failRun("bull-e2");
    const row = await runRow("bull-e2");

    await eraseUserKey();
    expect(await decryptField(row, "error")).toBe(PII_ERASED_SENTINEL);
  });

  test("erase subject key BEFORE onJobFailed: error column lands as [[erased]] instead of throwing", async () => {
    // The payload creates the key during onJobStart; eraseKey is a no-op on an unknown subject.
    await startRun("bull-e3", BY_USER_WITH_PAYLOAD);
    await eraseUserKey();

    await failRun("bull-e3");

    const row = await runRow("bull-e3");
    expect(row?.["status"]).toBe("failed");
    expect(row?.["error"]).toBe(PII_ERASED_SENTINEL);
  });

  test("system run (no triggeredById) → error column is encrypted under the system tenant key", async () => {
    await startRun("bull-e4", {}, CRON_JOB);
    await failRun("bull-e4", "plain sweep failure", CRON_JOB);
    const row = await runRow("bull-e4");
    expectEncryptedUnder(row?.["error"], SYSTEM_TENANT_SUBJECT);
    expect(await decryptField(row, "error")).toBe("plain sweep failure");
  });

  test("without a KMS the error column stays plaintext (rollout mode)", async () => {
    await startRun("bull-e5", BY_USER);
    resetPiiSubjectKmsForTests();
    await failRun("bull-e5");
    expect((await runRow("bull-e5"))?.["error"]).toBe(SECRET_ERROR);
  });
});

// markStaleJobRunsFailed is a second writer of `error`, matching rows of different users in one
// pass: it must encrypt per row, or detail.query.ts's decrypt fails loud on plaintext siblings.
describe("jobs stale-run sweep error column under KMS", () => {
  async function seedStaleRunning(triggeredById?: string): Promise<string> {
    const id = generateId();
    await seedRow(testDb.db, jobRunsTable, {
      id,
      tenantId: SYSTEM_TENANT_ID,
      insertedById: "system",
      jobName: EXPORT_JOB,
      bullJobId: `bull-${id}`,
      status: "running",
      attempt: 1,
      startedAt: sql`now() - interval '48 hours'`,
      ...(triggeredById !== undefined ? { triggeredById } : {}),
    });
    return id;
  }

  async function sweep(expectedMarked: number): Promise<void> {
    const result = await markStaleJobRunsFailed(testDb.db, 24);
    expect(result.runsMarkedFailed).toBe(expectedMarked);
  }

  const rowById = (id: string) => fetchOne(testDb.db, jobRunsTable, { id });

  test("stale row's error is stored as ciphertext under its own triggering user, not the sentinel", async () => {
    const id = await seedStaleRunning(USER_ID);

    await sweep(1);

    const row = await rowById(id);
    expect(row?.["status"]).toBe("failed");
    expectEncryptedUnder(row?.["error"], `user:${USER_ID}`);
    expect(await decryptField(row, "error")).toBe(STALE_JOB_RUN_ERROR);
  });

  test("two stale rows from different users each decrypt under their own key", async () => {
    const OTHER_USER_ID = "u-pii-stale-other";
    const idA = await seedStaleRunning(USER_ID);
    const idB = await seedStaleRunning(OTHER_USER_ID);

    await sweep(2);

    const rowA = await rowById(idA);
    const rowB = await rowById(idB);
    expect(String(rowA?.["error"])).toContain(`user:${USER_ID}`);
    expect(String(rowB?.["error"])).toContain(`user:${OTHER_USER_ID}`);
    expect(await decryptField(rowB, "error")).toBe(STALE_JOB_RUN_ERROR);
  });

  test("erase subject key before the sweep runs → error lands as the erased sentinel, sweep still succeeds", async () => {
    // onJobStart creates the key only when there is a payload to encrypt, and eraseKey is a
    // no-op on an unknown subject.
    await startRun("bull-warm-key", BY_USER_WITH_PAYLOAD);
    await eraseUserKey();

    const id = await seedStaleRunning(USER_ID);

    await sweep(1);

    const row = await rowById(id);
    expect(row?.["status"]).toBe("failed");
    expect(row?.["error"]).toBe(PII_ERASED_SENTINEL);
  });

  test("system-triggered stale row (no triggeredById) is encrypted under the system tenant key", async () => {
    const id = await seedStaleRunning();

    await markStaleJobRunsFailed(testDb.db, 24);

    const row = await rowById(id);
    expectEncryptedUnder(row?.["error"], SYSTEM_TENANT_SUBJECT);
    expect(await decryptField(row, "error")).toBe(STALE_JOB_RUN_ERROR);
  });

  test("without a KMS the error column stays plaintext (rollout mode)", async () => {
    const id = await seedStaleRunning(USER_ID);
    resetPiiSubjectKmsForTests();

    await markStaleJobRunsFailed(testDb.db, 24);

    expect((await rowById(id))?.["error"]).toBe(STALE_JOB_RUN_ERROR);
  });
});

// Dispatches the real jobs:query:details handler: a regression in detail.query.ts's decrypt
// wrapper would otherwise ship ciphertext to the job-run detail screen.
describe("jobs:query:details decrypts log messages and error end-to-end", () => {
  let detailLogger: JobRunLogger;

  const DETAIL_USER_ID = "u-pii-detail-1";
  const BY_DETAIL_USER = { triggeredById: DETAIL_USER_ID };
  const SECRET_DETAIL_LOG = "user export contained iban DE89370400440532013000";

  const detailStack = setupTestStackForSuite(() => ({
    features: [createJobsFeature()],
    jobs: {
      consumerLane: "worker",
      queueNamePrefix: testRunQueueNamePrefix("kumiko-jobs-detail-pii-test"),
    },
  }));

  beforeAll(() => {
    detailLogger = createJobRunLogger({ db: detailStack.db, registry: detailStack.registry });
  });

  beforeEach(() => {
    configurePiiSubjectKms(new InMemoryKmsAdapter());
  });

  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  const details = <T>(runId: string) =>
    detailStack.http.queryOk<T>(JobQueries.details, { runId }, TestUsers.systemAdmin);

  test("jobs:query:details returns plaintext log message even though the stored row is ciphertext", async () => {
    await detailLogger.onJobStart?.(EXPORT_JOB, "bull-detail-1", BY_DETAIL_USER);
    await detailLogger.onJobComplete?.(EXPORT_JOB, "bull-detail-1", 7, [
      logLine(SECRET_DETAIL_LOG),
    ]);

    const row = await runRow("bull-detail-1", detailStack.db);
    const storedLogs = await logsOf("bull-detail-1", detailStack.db);
    expect(isPiiCiphertext(storedLogs[0]?.["message"])).toBe(true);

    const result = await details<{ logs: readonly { message: string }[] }>(String(row?.["id"]));

    expect(result.logs).toHaveLength(1);
    expect(result.logs[0]?.message).toBe(SECRET_DETAIL_LOG);
  });

  test("jobs:query:details returns 25 plaintext log messages in insertion order", async () => {
    const messages = Array.from({ length: 25 }, (_, index) => `${SECRET_DETAIL_LOG} #${index}`);
    await detailLogger.onJobStart?.(EXPORT_JOB, "bull-detail-25", BY_DETAIL_USER);
    const lines = messages.map((message) => logLine(message));
    await detailLogger.onJobComplete?.(EXPORT_JOB, "bull-detail-25", 25, lines);

    const row = await runRow("bull-detail-25", detailStack.db);
    const result = await details<{ logs: readonly { message: string }[] }>(String(row?.["id"]));

    expect(result.logs.map((log) => log.message)).toEqual(messages);
  });

  test("jobs:query:details returns plaintext error even though the stored row is ciphertext", async () => {
    const SECRET_DETAIL_ERROR = "export failed for iban DE89370400440532013000";
    await detailLogger.onJobStart?.(EXPORT_JOB, "bull-detail-2", BY_DETAIL_USER);
    await detailLogger.onJobFailed?.(EXPORT_JOB, "bull-detail-2", SECRET_DETAIL_ERROR, []);

    const row = await runRow("bull-detail-2", detailStack.db);
    expect(isPiiCiphertext(row?.["error"])).toBe(true);

    const result = await details<{ error: string }>(String(row?.["id"]));

    expect(result.error).toBe(SECRET_DETAIL_ERROR);
  });

  test("jobs:query:details returns plaintext payload, error and log of a cron run (no triggeredById) stored under the system tenant key", async () => {
    const cronJob = "app:job:cron-detail";
    await detailLogger.onJobStart?.(cronJob, "bull-detail-cron", { payload: SECRET_PAYLOAD });
    await detailLogger.onJobFailed?.(cronJob, "bull-detail-cron", "cron boom", [
      logLine(SECRET_DETAIL_LOG, "error"),
    ]);

    const row = await runRow("bull-detail-cron", detailStack.db);
    expect(String(row?.["payload"])).toContain(SYSTEM_TENANT_SUBJECT);
    expect(String(row?.["error"])).toContain(SYSTEM_TENANT_SUBJECT);
    const storedLogs = await logsOf("bull-detail-cron", detailStack.db);
    expect(String(storedLogs[0]?.["message"])).toContain(SYSTEM_TENANT_SUBJECT);

    const result = await details<{
      payload: string;
      error: string;
      logs: readonly { message: string }[];
    }>(String(row?.["id"]));

    expect(result.payload).toBe(SECRET_PAYLOAD);
    expect(result.error).toBe("cron boom");
    expect(result.logs[0]?.message).toBe(SECRET_DETAIL_LOG);
  });

  test("jobs:query:list returns plaintext payload + error even though the stored row is ciphertext", async () => {
    const SECRET_LIST_ERROR = "export failed for iban DE89370400440532013000";
    // Distinct jobName + filter: earlier tests' rows are still in this table, encrypted under
    // keys the current per-test KMS no longer holds; an unfiltered list() would fail on them.
    const jobName = "app:job:export-list-pii-test";
    await detailLogger.onJobStart?.(jobName, "bull-detail-3", {
      ...BY_DETAIL_USER,
      payload: SECRET_PAYLOAD,
    });
    await detailLogger.onJobFailed?.(jobName, "bull-detail-3", SECRET_LIST_ERROR, []);

    const row = await runRow("bull-detail-3", detailStack.db);
    expect(isPiiCiphertext(row?.["payload"])).toBe(true);
    expect(isPiiCiphertext(row?.["error"])).toBe(true);

    const result = await detailStack.http.queryOk<{
      rows: readonly { id: string; payload: string | null; error: string | null }[];
    }>(JobQueries.list, { jobName, limit: 50 }, TestUsers.systemAdmin);

    const listed = result.rows.find((r) => r.id === String(row?.["id"]));
    expect(listed?.payload).toBe(SECRET_PAYLOAD);
    expect(listed?.error).toBe(SECRET_LIST_ERROR);
  });
});

// Dispatches the real jobs:write:retry handler: a missing decrypt (wrong AAD field name,
// sentinel mishandled) would otherwise ship a crash to the retry button.
describe("jobs:write:retry decrypts payload before dispatch", () => {
  let retryLogger: JobRunLogger;
  let retryKms: InMemoryKmsAdapter;

  const RETRY_USER_ID = "u-pii-retry-1";
  const RETRY_JOB_NAME = "retryapp:job:capture-import";
  const WITH_PAYLOAD = { triggeredById: RETRY_USER_ID, payload: SECRET_PAYLOAD };
  const capturedPayloads: Record<string, unknown>[] = [];
  const capturedTriggeredBy: (string | null)[] = [];
  const fanOutRuns: Record<string, unknown>[] = [];
  const eventRuns: Record<string, unknown>[] = [];
  const retryAppFeature = defineFeature("retryapp", (r) => {
    r.defineEvent("pinged", z.object({}), { piiFields: "none" });
    r.job({
      name: "captureImport",
      trigger: { manual: true },
      handler: async (payload, ctx) => {
        capturedPayloads.push(payload);
        capturedTriggeredBy.push(ctx.triggeredBy?.id ?? null);
      },
    });
    r.job({
      name: "fanOut",
      trigger: { manual: true },
      perTenant: true,
      handler: async (payload) => {
        fanOutRuns.push(payload);
      },
    });
    r.job({
      name: "onPing",
      trigger: { on: "pinged" },
      handler: async (payload) => {
        eventRuns.push(payload);
      },
    });
  });

  const retryStack = setupTestStackForSuite(() => ({
    features: [retryAppFeature, createJobsFeature()],
    jobs: {
      consumerLane: "worker",
      queueNamePrefix: testRunQueueNamePrefix("kumiko-jobs-retry-pii-test"),
    },
  }));

  beforeAll(() => {
    retryLogger = createJobRunLogger({ db: retryStack.db, registry: retryStack.registry });
  });

  beforeEach(() => {
    capturedPayloads.length = 0;
    capturedTriggeredBy.length = 0;
    fanOutRuns.length = 0;
    eventRuns.length = 0;
    retryKms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(retryKms);
  });

  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  const retryRow = (bullJobId: string) => runRow(bullJobId, retryStack.db);

  async function failedRun(
    bullJobId: string,
    data: RunData = WITH_PAYLOAD,
    jobName = RETRY_JOB_NAME,
  ) {
    await retryLogger.onJobStart?.(jobName, bullJobId, data);
    await retryLogger.onJobFailed?.(jobName, bullJobId, "boom", []);
    return retryRow(bullJobId);
  }

  const retryOk = (runId: unknown) =>
    retryStack.http.writeOk<{ jobName: string; bullJobId: string; retriedFromRunId: string }>(
      JobHandlers.retry,
      { runId },
      TestUsers.systemAdmin,
    );

  const retryErr = (runId: unknown) =>
    retryStack.http.writeErr(JobHandlers.retry, { runId }, TestUsers.systemAdmin);

  test("retry decrypts an encrypted run payload and dispatches the plaintext", async () => {
    const row = await failedRun("bull-retry-1");
    expect(isPiiCiphertext(row?.["payload"])).toBe(true);
    expect(row?.["status"]).toBe("failed");

    const result = await retryOk(row?.["id"]);
    expect(result.jobName).toBe(RETRY_JOB_NAME);

    await waitFor(() => {
      expect(capturedPayloads).toHaveLength(1);
    });
    expect(capturedPayloads[0]).toEqual(JSON.parse(SECRET_PAYLOAD));
  });

  test("retry on a run whose payload key was erased is rejected instead of crashing", async () => {
    const row = await failedRun("bull-retry-2");
    await retryKms.eraseKey({ kind: "user", userId: RETRY_USER_ID });

    const errInfo = await retryErr(row?.["id"]);
    expect(errInfo.code).toBe("unprocessable");
    expect(errInfo.details).toMatchObject({ reason: "job_payload_erased" });
  });

  // Without the original owner on the retried BullMQ job, onJobStart sees triggeredById: null and
  // the retried payload lands unshreddable. The retried run's row can't be asserted directly: this
  // stack wires no job-run-logger into the runner.
  test("retry re-dispatches with the original run's triggeredById so the new run's payload stays encrypted", async () => {
    const originalRow = await failedRun("bull-retry-5");
    expect(isPiiCiphertext(originalRow?.["payload"])).toBe(true);
    expect(originalRow?.["triggeredById"]).toBe(RETRY_USER_ID);

    await retryOk(originalRow?.["id"]);

    await waitFor(() => {
      expect(capturedTriggeredBy).toHaveLength(1);
    });

    expect(capturedTriggeredBy).toEqual([RETRY_USER_ID]);
    expect(capturedTriggeredBy[0]).not.toBe(TestUsers.systemAdmin.id);
    expect(capturedPayloads).toEqual([JSON.parse(SECRET_PAYLOAD)]);
  });

  test("retry on an encrypted payload while no KMS is configured is rejected instead of crashing", async () => {
    const row = await failedRun("bull-retry-6");
    expect(isPiiCiphertext(row?.["payload"])).toBe(true);
    resetPiiSubjectKmsForTests();

    const errInfo = await retryErr(row?.["id"]);
    expect(errInfo.code).toBe("unprocessable");
    expect(capturedPayloads).toHaveLength(0);
  });

  // The other producer of PII_ERASED_SENTINEL: onJobStart stores the literal string when the key
  // is already gone, and retry must reject that like a decrypt-time one.
  test("retry on a run whose payload was stored as the erased sentinel is rejected", async () => {
    await retryLogger.onJobStart?.(RETRY_JOB_NAME, "bull-retry-3", WITH_PAYLOAD);
    await retryKms.eraseKey({ kind: "user", userId: RETRY_USER_ID });

    const row = await failedRun("bull-retry-4");
    expect(row?.["payload"]).toBe(PII_ERASED_SENTINEL);

    const errInfo = await retryErr(row?.["id"]);
    expect(errInfo.code).toBe("unprocessable");
    expect(errInfo.details).toMatchObject({ reason: "job_payload_erased" });
  });

  test.each([
    ["a perTenant job run (no fan-out)", "fan-out", "bull-retry-fanout", fanOutRuns],
    ["an event-triggered job run (empty payload)", "on-ping", "bull-retry-event", eventRuns],
  ])("retry of %s is refused", async (_label, job, bullJobId, runs) => {
    const data = { triggeredById: RETRY_USER_ID };
    const row = await failedRun(bullJobId, data, `retryapp:job:${job}`);

    const errInfo = await retryErr(row?.["id"]);
    expect(errInfo.code).toBe("unprocessable");
    expect(errInfo.details).toMatchObject({ reason: "job_not_retryable" });
    expect(runs).toHaveLength(0);
  });

  test("retry of a run whose job is no longer registered is a not_found, not a 500", async () => {
    const data = { triggeredById: RETRY_USER_ID };
    const row = await failedRun("bull-retry-removed", data, "retryapp:job:removed");

    const errInfo = await retryErr(row?.["id"]);
    expect(errInfo.code).toBe("not_found");
  });
});
