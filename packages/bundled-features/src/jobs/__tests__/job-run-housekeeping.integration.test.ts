// Which old job runs the retention and the stale sweep touch. Both jobs go through the real queue:
// a direct handler call would not prove that they are registered and dispatchable.

import { beforeEach, describe, expect, test } from "bun:test";
import { fetchOne, insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  resetTestTables,
  runJob,
  seedRow,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { deleteStaleJobRuns } from "../db/queries/retention.ts";
import { markStaleJobRunsFailed, STALE_JOB_RUN_ERROR } from "../db/queries/stale-run-sweep.ts";
import { DEFAULT_JOB_RUN_RETENTION_DAYS } from "../handlers/retention-cleanup.job.ts";
import { DEFAULT_JOB_RUN_STALE_TIMEOUT_HOURS } from "../handlers/stale-run-sweep.job.ts";
import { jobRunLogsTable, jobRunsTable } from "../job-run-table.ts";
import { tenantJobRunsTable } from "../tenant-job-run-table.ts";
import { jobsStage, seedRun } from "./jobs-stage.ts";

const RETENTION = "jobs:job:retention-cleanup";
const SWEEP = "jobs:job:stale-run-sweep";
const SWEPT = `failed: ${STALE_JOB_RUN_ERROR}`;
const DAY = 24;
const EXPIRED = DEFAULT_JOB_RUN_RETENTION_DAYS * DAY + DAY;
const STALE = DEFAULT_JOB_RUN_STALE_TIMEOUT_HOURS + 1;

type AgedRun = readonly [status: string, ageHours: number];
const hoursAgo = (hours: number) => Temporal.Now.instant().subtract({ hours });

const stack = jobsStage([]);
const shortWindows = jobsStage([], {}, { retentionDays: 3, staleRunTimeoutHours: 2 });

/** What became of each seeded run: its status, the error behind it, or "gone". */
async function runsAfter(on: TestStack, jobName: string, runs: readonly AgedRun[]) {
  const ids: string[] = [];
  for (const [status, ageHours] of runs) {
    const startedAt = hoursAgo(ageHours);
    ids.push(await seedRun(on.db, { status, startedAt, insertedAt: startedAt }));
  }
  await runJob(on, jobName);
  const outcomes: string[] = [];
  for (const id of ids) {
    const run = await fetchOne<{ status: string; error: string | null }>(on.db, jobRunsTable, {
      id,
    });
    outcomes.push(run ? [run.status, run.error].filter(Boolean).join(": ") : "gone");
  }
  return outcomes;
}

test.each<[string, string, AgedRun[], string[]]>([
  [
    "the retention deletes runs older than 30 days and keeps recent ones",
    RETENTION,
    [
      ["completed", EXPIRED],
      ["completed", DAY],
    ],
    ["gone", "completed"],
  ],
  ["the sweep fails a stale running run", SWEEP, [["running", STALE]], [SWEPT]],
  [
    "the sweep fails every stale run at once and leaves a fresh one running",
    SWEEP,
    [
      ["running", STALE],
      ["running", STALE],
      ["running", STALE],
      ["running", 0],
    ],
    [SWEPT, SWEPT, SWEPT, "running"],
  ],
  [
    "the sweep leaves a run within the timeout running",
    SWEEP,
    [
      ["running", STALE],
      ["running", 1],
    ],
    [SWEPT, "running"],
  ],
  [
    "the sweep leaves an old completed run alone",
    SWEEP,
    [
      ["running", STALE],
      ["completed", STALE + 4],
    ],
    [SWEPT, "completed"],
  ],
])("%s", async (_what, jobName, runs, expected) => {
  expect(await runsAfter(stack, jobName, runs)).toEqual(expected);
});

test("the retention deletes the log lines of a run with it", async () => {
  const startedAt = hoursAgo(EXPIRED);
  const runId = await seedRun(stack.db, { startedAt, insertedAt: startedAt });
  const line = { runId, level: "info", message: "old log line", timestamp: startedAt };
  await seedRow(stack.db, jobRunLogsTable, line);
  const logs = () => selectMany(stack.db, jobRunLogsTable, { runId });
  expect(await logs()).toHaveLength(1);
  await runJob(stack, RETENTION);
  expect(await logs()).toHaveLength(0);
});

test.each<[string, string, AgedRun[], string[]]>([
  [
    "retentionDays",
    RETENTION,
    [
      ["completed", 5 * DAY],
      ["completed", DAY],
    ],
    ["gone", "completed"],
  ],
  [
    "staleRunTimeoutHours",
    SWEEP,
    [
      ["running", 3],
      ["running", 1],
    ],
    [SWEPT, "running"],
  ],
])("a configured %s replaces the default", async (_option, jobName, runs, expected) => {
  expect(await runsAfter(shortWindows, jobName, runs)).toEqual(expected);
});

describe("the runs a tenant sees", () => {
  const { tenantId } = userOfNewTenant();
  const sweep = () => markStaleJobRunsFailed(stack.db, 24, 30);
  const purge = () => deleteStaleJobRuns(stack.db, 30);

  beforeEach(() => resetTestTables(stack.db, [tenantJobRunsTable]));

  async function seedTenantRuns(runs: readonly AgedRun[]): Promise<void> {
    for (const [index, [status, ageHours]] of runs.entries()) {
      const at = hoursAgo(ageHours);
      await insertOne(stack.db, tenantJobRunsTable, {
        tenantId,
        jobName: "app:job:housekeeping",
        subject: null,
        bullJobId: String(index),
        status,
        queuedAt: at,
        startedAt: status === "queued" ? null : at,
        updatedAt: at,
      });
    }
  }
  async function statuses(): Promise<Record<string, string>> {
    const rows = await selectMany<{ bullJobId: string; status: string }>(
      stack.db,
      tenantJobRunsTable,
      { tenantId },
    );
    return Object.fromEntries(rows.map((row) => [row.bullJobId, row.status]));
  }

  test("the sweep fails old running runs and drops queued ones past the retention", async () => {
    await seedTenantRuns([
      ["running", 48],
      ["running", 1],
      ["queued", 40 * DAY],
      ["queued", 48],
      ["queued", 1],
      ["completed", 48],
    ]);
    await sweep();
    expect(await statuses()).toEqual({
      0: "failed",
      1: "running",
      3: "queued",
      4: "queued",
      5: "completed",
    });
  });
  test("the retention deletes old finished runs only", async () => {
    await seedTenantRuns([
      ["completed", 40 * DAY],
      ["failed", 40 * DAY],
      ["completed", DAY],
      ["running", 40 * DAY],
    ]);
    await purge();
    expect(await statuses()).toEqual({ 2: "completed", 3: "running" });
  });
  test("both name the tenants whose runs they removed, and none when nothing was", async () => {
    await seedTenantRuns([
      ["queued", 40 * DAY],
      ["completed", 40 * DAY],
    ]);
    expect((await sweep()).changedTenantIds).toEqual([tenantId]);
    expect((await purge()).runTenantIds).toEqual([tenantId]);

    expect((await sweep()).changedTenantIds).toEqual([]);
    expect(await purge()).toMatchObject({ runTenantIds: [], failureTenantIds: [] });
  });
});
