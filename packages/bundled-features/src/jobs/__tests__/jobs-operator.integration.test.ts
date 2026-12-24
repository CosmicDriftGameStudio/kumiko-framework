// What a SystemAdmin sees of job runs and does with them over HTTP, and that nobody else can.

import { beforeAll, describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { rolesOf, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createJobsFeature } from "../feature.ts";
import {
  JOB_RUN_DETAIL_SCREEN_ID,
  JOB_RUNS_SCREEN_ID,
  JobErrors,
  JobHandlers,
  JobQueries,
} from "../web/constants.ts";
import { type JobRun, jobsStage, operatorOn, seedRun } from "./jobs-stage.ts";

const SYNC = "app:job:sync-data";
const IMPORT = "app:job:failing-import";
const ECHO = "app:job:manual-echo";
const CLEANUP = "app:job:daily-cleanup";
const UNKNOWN_RUN = "00000000-0000-4000-8000-000000099999";

const { systemAdmin } = TestUsers;
const tenantAdmin = createTestUser({ id: 3, roles: ["TenantAdmin"] });
const member = createTestUser({ id: 4, roles: ["User"] });

const syncedPayloads: Record<string, unknown>[] = [];
const appFeature = defineFeature("app", (r) => {
  const manual = { manual: true } as const;
  r.job({
    name: "syncData",
    trigger: manual,
    handler: async (payload, ctx) => {
      ctx.obs.log?.info("Starting sync...");
      syncedPayloads.push(payload);
      ctx.obs.log?.info(`Synced ${Object.keys(payload).length} fields`);
      ctx.obs.log?.info("Sync complete");
    },
  });
  r.job({
    name: "failingImport",
    trigger: manual,
    handler: async (_payload, ctx) => {
      ctx.obs.log?.info("Connecting to import source...");
      throw new Error("import source unreachable");
    },
  });
  const schema = z.object({ entity: z.string().min(1) });
  r.job({ name: "manualEcho", trigger: manual, schema, handler: async () => {} });
  r.job({ name: "warmCache", trigger: manual, runOnBoot: true, handler: async () => {} });
  r.job({ name: "cronOnly", trigger: { cron: "0 * * * *" }, handler: async () => {} });
  r.job({ name: "dailyCleanup", trigger: { maintenance: true }, handler: async () => {} });
});

const stack = jobsStage([appFeature], { jobs: { scheduleCronJobs: false } });
const operator = operatorOn(stack);
// Job monitoring is cross-tenant by design.
const operatorOfOtherTenant = operatorOn(
  stack,
  createTestUser({ id: 20, tenantId: testTenantId(2), roles: ["SystemAdmin"] }),
);

let completed: JobRun;
let failed: JobRun;
beforeAll(async () => {
  completed = await operator.runOf(SYNC, { source: "crm" });
  failed = await operator.runOf(IMPORT);
  // Paging over all runs needs a still list, so the boot run has to be over.
  await waitFor(async () => {
    const { rows } = await operator.list({ jobName: "app:job:warm-cache" });
    expect(rows.map((run) => run.status)).toEqual(["completed"]);
  });
});

describe("trigger", () => {
  test("starts the job with the given payload", async () => {
    const started = await operator.trigger(SYNC, { source: "erp" });
    expect(started).toEqual({ jobName: SYNC, bullJobId: expect.any(String) });
    await operator.finishedRun(SYNC, started.bullJobId);
    expect(syncedPayloads).toContainEqual({ source: "erp" });
  });
  test("a successful run is listed as completed, with its duration and end", () => {
    expect(completed).toMatchObject({ status: "completed", finishedAt: expect.any(String) });
    expect(completed.duration).toBeGreaterThanOrEqual(0);
  });
  test("a failing job is started as well and its run is listed as failed", () => {
    expect(failed).toMatchObject({ jobName: IMPORT, status: "failed" });
  });
  test("a failed run carries the error message", () => {
    expect(failed.error).toContain("import source unreachable");
  });
  test("starts a maintenance job on demand", async () => {
    expect((await operator.runOf(CLEANUP)).status).toBe("completed");
  });
  test("accepts a payload that matches the job schema", async () => {
    expect((await operator.runOf(ECHO, { entity: "credit" })).status).toBe("completed");
  });
  test("rejects a payload that does not match the job schema", async () => {
    const payload = { jobName: ECHO, payload: {} };
    const refusal = await stack.http.writeErr(JobHandlers.trigger, payload, systemAdmin);
    expect(refusal.code).toBe("validation_error");
  });
  test.each([
    ["a cron-only job", { jobName: "app:job:cron-only" }, JobErrors.notManual],
    ["broken JSON", { jobName: ECHO, payload: "{not json" }, JobErrors.invalidPayload],
    ["a JSON array", { jobName: ECHO, payload: "[1,2]" }, JobErrors.invalidPayload],
    ["JSON null", { jobName: ECHO, payload: "null" }, JobErrors.invalidPayload],
  ])("rejects %s", async (_what, payload, reason) => {
    const refusal = await stack.http.writeErr(JobHandlers.trigger, payload, systemAdmin);
    expect(refusal).toMatchObject({ code: "unprocessable", details: { reason } });
  });
});

describe("list", () => {
  const statusIn = (...value: string[]) => ({ filters: [{ field: "status", op: "in", value }] });

  test("without a filter shows the runs of every job", async () => {
    const ids = (await operator.list()).rows.map((run) => run.id);
    expect(ids).toEqual(expect.arrayContaining([completed.id, failed.id]));
  });
  test.each<[string, object, "status" | "jobName", string[]]>([
    ["status", { status: "completed" }, "status", ["completed"]],
    ["jobName", { jobName: SYNC }, "jobName", [SYNC]],
    ["several statuses", statusIn("completed", "failed"), "status", ["completed", "failed"]],
  ])("filters by %s", async (_what, filter, column, expected) => {
    const { rows } = await operator.list(filter);
    expect([...new Set(rows.map((run) => run[column]))].sort()).toEqual(expected);
  });
  test.each([
    ["a fractional limit", { limit: 2.5 }],
    ["a malformed cursor", { cursor: Buffer.from("-3").toString("base64url") }],
    ["a filter on an unknown field", { filters: [{ field: "jobName", op: "in", value: [SYNC] }] }],
  ])("rejects %s", async (_what, payload) => {
    expect((await stack.http.query(JobQueries.list, payload, systemAdmin)).status).toBe(400);
  });
  test("rejects a limit above the maximum and accepts the maximum", async () => {
    const statusFor = async (limit: number) =>
      (await stack.http.query(JobQueries.list, { limit }, systemAdmin)).status;
    expect([await statusFor(201), await statusFor(200)]).toEqual([400, 200]);
  });
  test("no matching run is an empty list, and there is no total unless asked for", async () => {
    const page = await operator.list({ jobName: "app:job:never-ran" });
    expect(page).toEqual({ rows: [], nextCursor: null });
  });
  test("the total is the full match count, not capped by the limit", async () => {
    const jobName = "app:job:total-count-probe";
    for (let i = 0; i < 6; i++) await seedRun(stack.db, { jobName });
    const page = await operator.list({ jobName, limit: 2, totalCount: true });
    expect([page.rows.length, page.total]).toStrictEqual([2, 6]);
  });

  describe("cursor paging repeats and skips no run", () => {
    const jobName = "app:job:keyset-probe";
    const finished = ["completed", "completed", "failed"];
    const everyStatus = [...finished, "queued", "running"];

    beforeAll(async () => {
      const at = (minute: number) => Temporal.Instant.from(`2026-01-01T00:0${minute}:00Z`);
      for (const [status, minute, duration] of [
        ["running", 1, null],
        ["completed", 2, 10],
        ["completed", 2, 10],
        ["failed", 3, 30],
        ["queued", 4, null],
      ] as const) {
        await seedRun(stack.db, { jobName, status, startedAt: at(minute), duration });
      }
    });

    async function pagedIds(payload: object, limit: number): Promise<string[]> {
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await operator.list({ ...payload, limit, ...(cursor && { cursor }) });
        expect(page.rows.length).toBeGreaterThan(0);
        ids.push(...page.rows.map((run) => run.id));
        cursor = page.nextCursor;
      } while (cursor !== null);
      return ids;
    }

    test("across all jobs, one run per page", async () => {
      const { rows } = await operator.list();
      expect(rows.length).toBeGreaterThanOrEqual(2);
      expect(await pagedIds({}, 1)).toEqual(rows.map((run) => run.id));
    });
    test.each<[string, string, object, string[]]>([
      ["startedAt", "desc", {}, everyStatus],
      ["duration", "asc", {}, everyStatus],
      ["duration", "desc", {}, everyStatus],
      ["jobName", "asc", {}, everyStatus],
      ["status", "asc", statusIn("completed", "failed"), finished],
    ])("sorted by %s %s with filter %j", async (sort, sortDirection, filter, statuses) => {
      const query = { jobName, sort, sortDirection, ...filter };
      const { rows } = await operator.list({ ...query, limit: 200 });
      expect(rows.map((run) => run.status).sort()).toEqual(statuses);
      expect(new Set(rows.map((run) => run.jobName))).toEqual(new Set([jobName]));
      const paged = await pagedIds(query, 2);
      expect(paged).toEqual(rows.map((run) => run.id));
      expect(new Set(paged).size).toBe(paged.length);
    });
  });
});

describe("details", () => {
  test("shows one run with all fields", async () => {
    expect(await operator.details(completed.id)).toMatchObject({
      id: completed.id,
      jobName: SYNC,
      status: "completed",
      duration: expect.any(Number),
      startedAt: expect.any(String),
      finishedAt: expect.any(String),
    });
  });
  test("shows what the job logged", async () => {
    const logs = (await operator.details(completed.id))?.logs;
    expect(logs?.map(({ level, message }) => [level, message])).toEqual([
      ["info", "Starting sync..."],
      ["info", "Synced 1 fields"],
      ["info", "Sync complete"],
    ]);
  });
  test("shows what a failed job logged before the error, then the error", async () => {
    const logs = (await operator.details(failed.id))?.logs;
    expect(logs?.map(({ level, message }) => [level, message])).toEqual([
      ["info", "Connecting to import source..."],
      ["error", expect.stringContaining("import source unreachable")],
    ]);
  });
  test("is null for an unknown run", async () => {
    expect(await operator.details(UNKNOWN_RUN)).toBeNull();
  });
});

describe("retry", () => {
  test("starts a failed job again as a new run", async () => {
    const retried = await operator.retry(failed.id);
    expect(retried).toMatchObject({ jobName: IMPORT, retriedFromRunId: failed.id });
    const secondRun = await operator.finishedRun(IMPORT, retried.bullJobId);
    expect(secondRun.id).not.toBe(failed.id);
  });
  test("rejects a run that did not fail", async () => {
    const payload = { runId: completed.id };
    const refusal = await stack.http.writeErr(JobHandlers.retry, payload, systemAdmin);
    expect(refusal).toMatchObject({
      code: "unprocessable",
      details: { reason: "only_failed_jobs_can_be_retried" },
    });
  });
});

describe("a SystemAdmin of another tenant", () => {
  test("sees the run in the list and in detail", async () => {
    const { rows } = await operatorOfOtherTenant.list({ jobName: SYNC });
    expect(rows.map((run) => run.bullJobId)).toContain(completed.bullJobId);
    expect((await operatorOfOtherTenant.details(completed.id))?.id).toBe(completed.id);
  });
  test("can retry the failed run", async () => {
    const retried = await operatorOfOtherTenant.retry(failed.id);
    expect(retried.retriedFromRunId).toBe(failed.id);
  });
});

test("the catalog lists manual and maintenance jobs including the built-in ones", async () => {
  type CatalogRow = { jobName: string; perTenant: boolean; payloadSchema: object | null };
  const { rows } = await stack.http.queryOk<{ rows: readonly CatalogRow[] }>(
    JobQueries.catalog,
    {},
    systemAdmin,
  );
  const byName = new Map(rows.map((row) => [row.jobName, row]));
  const builtIn = ["jobs:job:reindex-entity", "jobs:job:projection-rebuild"];
  expect([...byName.keys()]).toEqual(expect.arrayContaining([ECHO, CLEANUP, ...builtIn]));
  expect(byName.has("app:job:cron-only")).toBe(false);
  expect(byName.get(ECHO)?.payloadSchema).toMatchObject({ type: "object" });
  expect(byName.get("jobs:job:reindex-entity")?.perTenant).toBe(true);
});

describe("only a SystemAdmin gets in", () => {
  test("every handler asks for the role", () => {
    const { registry } = stack;
    const { list, details, catalog } = JobQueries;
    const handlers = [
      ...[list, details, catalog].map((name) => registry.getQueryHandler(name)),
      ...[JobHandlers.trigger, JobHandlers.retry].map((name) => registry.getWriteHandler(name)),
    ];
    expect(handlers.map((handler) => rolesOf(handler?.access))).toEqual(
      Array(5).fill(["SystemAdmin"]),
    );
  });
  test.each([JOB_RUNS_SCREEN_ID, JOB_RUN_DETAIL_SCREEN_ID])("screen %s asks for it", (id) => {
    expect(createJobsFeature().screens[id]).toMatchObject({ access: { roles: ["SystemAdmin"] } });
  });
  test.each([
    ["TenantAdmin", "list", tenantAdmin, JobQueries.list, {}],
    ["TenantAdmin", "details", tenantAdmin, JobQueries.details, { runId: UNKNOWN_RUN }],
    ["TenantAdmin", "catalog", tenantAdmin, JobQueries.catalog, {}],
    ["User", "list", member, JobQueries.list, {}],
  ])("a %s is refused the %s", async (_role, _what, user, type, payload) => {
    expect((await stack.http.query(type, payload, user)).status).toBe(403);
  });
  test.each([
    ["TenantAdmin", "a manual job", tenantAdmin, SYNC],
    ["TenantAdmin", "a maintenance job", tenantAdmin, CLEANUP],
    ["User", "a manual job", member, SYNC],
  ])("a %s cannot trigger %s", async (_role, _what, user, jobName) => {
    expect((await stack.http.write(JobHandlers.trigger, { jobName }, user)).status).toBe(403);
  });
});
