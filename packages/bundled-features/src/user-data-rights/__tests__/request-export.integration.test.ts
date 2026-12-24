// Asking for one's own export: one active job per person whatever the tenant, its status, and
// what the database itself guarantees about the jobs.
import { describe, expect, test } from "bun:test";
import { asRawClient, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import {
  seedRowViaEventStore,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { ACTIVE_JOB_CONSTRAINT, EXPORT_JOB_STATUS, exportJobsTable } from "../schema/export-job.ts";
import { UserDataRightsHandlers, UserDataRightsQueries } from "../web/constants.ts";
import { aMinuteAgo, dataRightsSuite, newTenantId } from "./data-rights-stage.ts";

const { Pending, Running, Done, Failed } = EXPORT_JOB_STATUS;
const { stack, jobOf, changeJob, requestExport } = dataRightsSuite();

const click = (user: SessionUser) =>
  stack.http.writeOk<{ jobId: string; status: string; isExisting: boolean }>(
    UserDataRightsHandlers.requestExport,
    {},
    user,
  );
const statusFor = (user: SessionUser) =>
  stack.http.queryOk<{ hasJob: boolean; job?: object }>(
    UserDataRightsQueries.exportStatus,
    {},
    user,
  );
const jobs = () =>
  selectMany<{ id: string; userId: string; requestedFromTenantId: string; status: string }>(
    stack.db,
    exportJobsTable,
  );
const jobEventTypes = async () =>
  (await storedEvents(stack.db, { aggregateType: "export-job" })).map(({ type }) => type);

/** A job as it stands in the database, past the check of the handler. */
async function storedJob({ id: userId, tenantId }: SessionUser, status: string, fields = {}) {
  const id: string = crypto.randomUUID();
  await seedRowViaEventStore(stack.db, exportJobsTable, {
    id,
    tenantId,
    userId,
    requestedFromTenantId: tenantId,
    status,
    requestedAt: Temporal.Now.instant(),
    ...fields,
  });
  return id;
}

describe("a click", () => {
  test("creates one pending job; the next one gets the same, from any tenant", async () => {
    const alice = userOfNewTenant(["Member"]);
    const { jobId, ...first } = await click(alice);
    expect(first).toEqual({ status: Pending, isExisting: false });
    expect(jobId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/);
    const existing = { jobId, status: Pending, isExisting: true };
    expect(await click(alice)).toEqual(existing);
    expect(await click({ ...alice, tenantId: newTenantId() })).toEqual(existing);
    expect(await jobs()).toMatchObject([
      { id: jobId, userId: alice.id, requestedFromTenantId: alice.tenantId, status: Pending },
    ]);
    expect(await jobEventTypes()).toEqual(["export-job.created"]);
  });

  test("creates one job when it comes twice at the same time", async () => {
    const alice = userOfNewTenant(["Member"]);
    const answers = await Promise.all([click(alice), click(alice)]);
    expect(new Set(answers.map(({ jobId }) => jobId)).size).toBe(1);
    expect(answers.map(({ isExisting }) => isExisting).sort()).toEqual([false, true]);
    expect(await jobs()).toHaveLength(1);
  });

  test("creates a new job once the last one is done", async () => {
    const alice = userOfNewTenant(["Member"]);
    const { jobId } = await click(alice);
    await changeJob(jobId, { status: Done });
    const next = await click(alice);
    expect(next.isExisting).toBe(false);
    expect(next.jobId).not.toBe(jobId);
    expect(await jobs()).toHaveLength(2);
  });
});

describe("the status", () => {
  test("is that of the newest job, from every tenant, and only one's own", async () => {
    const [alice, bob] = [userOfNewTenant(["Member"]), userOfNewTenant(["Member"])];
    expect(await statusFor(alice)).toEqual({ hasJob: false });
    await storedJob(alice, Done, { requestedAt: aMinuteAgo() });
    const id = await requestExport(alice);
    const pending = {
      hasJob: true,
      job: {
        id,
        status: Pending,
        requestedAt: expect.any(String),
        completedAt: null,
        expiresAt: null,
        errorMessage: null,
      },
    };
    expect(await statusFor(alice)).toMatchObject(pending);
    expect((await statusFor({ ...alice, tenantId: newTenantId() })).hasJob).toBe(true);
    expect(await statusFor({ ...bob, tenantId: alice.tenantId })).toEqual({ hasJob: false });
  });
});

test("a SystemAdmin sees the jobs of every tenant, as a list and one by one", async () => {
  const systemAdmin = userOfNewTenant(["SystemAdmin"]);
  const ids = [
    await requestExport(userOfNewTenant(["Member"])),
    await requestExport(userOfNewTenant(["Member"])),
  ];
  const { rows } = await stack.http.queryOk<{ rows: { id: string }[] }>(
    "user-data-rights:query:export-job:list",
    {},
    systemAdmin,
  );
  expect(rows.map(({ id }) => id).sort()).toEqual([...ids].sort());
  const detail = "user-data-rights:query:export-job:detail";
  for (const id of ids) {
    expect(await stack.http.queryOk<object>(detail, { id }, systemAdmin)).toMatchObject({ id });
  }
});

describe("the database", () => {
  test.each([
    [Pending, Pending],
    [Pending, Running],
    [Running, Pending],
  ])("refuses next to a %s job a %s one of the same person", async (first, second) => {
    const alice = userOfNewTenant(["Member"]);
    await storedJob(alice, first);
    await expect(storedJob(alice, second)).rejects.toThrow(
      new RegExp(`failed: unique_violation .*"constraintName":"${ACTIVE_JOB_CONSTRAINT}"`),
    );
    expect(await jobs()).toHaveLength(1);
  });

  test.each([
    [Done, Pending],
    [Failed, Pending],
    [Done, Done],
  ])("keeps a %s job next to a %s one", async (first, second) => {
    const alice = userOfNewTenant(["Member"]);
    await storedJob(alice, first);
    await storedJob(alice, second);
    expect(await jobs()).toHaveLength(2);
  });

  test("lets others have a job meanwhile, and the person again once theirs is done", async () => {
    const alice = userOfNewTenant(["Member"]);
    const running = await storedJob(alice, Running);
    await storedJob(userOfNewTenant(["Member"]), Pending);
    await changeJob(running, { status: Done });
    await storedJob(alice, Pending);
    expect(await jobs()).toHaveLength(3);
  });

  test.each([[3_000_000_000], [2 ** 50]])("keeps a size of %d bytes exactly", async (size) => {
    const id = await storedJob(userOfNewTenant(["Member"]), Done, { bytesWritten: size });
    expect((await jobOf(id)).bytesWritten).toBe(size);
  });

  test("has a bigint column for the size", async () => {
    const columns = await asRawClient(stack.db).unsafe(`
      SELECT data_type FROM information_schema.columns
      WHERE table_name = 'read_export_jobs' AND column_name = 'bytes_written'
    `);
    expect([...columns]).toEqual([{ data_type: "bigint" }]);
  });
});

describe("with a job worker", () => {
  const worker = dataRightsSuite({
    fileStore: createInMemoryFileProvider(),
    jobs: { consumerLane: "worker" },
  });

  test("the export runs right after the request, without the maintenance run", async () => {
    const jobId = await worker.requestExport(await worker.member({ tenants: [newTenantId()] }));
    await worker.stack.drainJobs();
    expect((await worker.jobOf(jobId)).status).toBe(Done);
  });
});
