// What the run logger stores for each callback of the job runner: the run the operator sees, the
// run and the failure the tenant sees, and the lists it signals.

import { describe, expect, test } from "bun:test";
import { insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { serializeJobSubject } from "@cosmicdrift/kumiko-framework/jobs";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { createJobRunLogger } from "../job-run-logger.ts";
import { jobRunLogsTable, jobRunsTable } from "../job-run-table.ts";
import { TENANT_JOB_FAILURE_SOURCE, TENANT_JOB_RUN_SOURCE } from "../live-sources.ts";
import { tenantJobFailuresTable } from "../tenant-job-failure-table.ts";
import { tenantJobRunsTable } from "../tenant-job-run-table.ts";
import { JobQueries } from "../web/constants.ts";
import { type JobRun, jobsStage } from "./jobs-stage.ts";

const stack = jobsStage([]);
const newLogger = () => createJobRunLogger({ db: stack.db, registry: stack.registry });

type TenantRun = {
  readonly status: string;
  readonly bullJobId: string;
  readonly finishedAt: Temporal.Instant | null;
};
const tenantRuns = (where: Record<string, unknown>) =>
  selectMany<TenantRun>(stack.db, tenantJobRunsTable, where);

type ReportedJob = { user?: SessionUser; jobName?: string; bullJobId?: string };

/** One BullMQ job of a tenant, as the runner reports it to the logger. */
function reportedJob({
  user = userOfNewTenant(),
  bullJobId = crypto.randomUUID(),
  jobName = `app:job:${bullJobId}`,
}: ReportedJob = {}) {
  const { tenantId } = user;
  const logger = newLogger();
  const run = { attempt: 1, tenantVisibleRun: { tenantId, subject: null } };
  const outcome = (finalAttempt: boolean) => ({
    tenantId,
    finalAttempt,
    tenantVisibleRun: { subject: null },
  });
  return {
    queued: (jobCreatedAtMs = Date.now()) =>
      logger.onJobQueued?.(jobName, bullJobId, { tenantId, subject: null, jobCreatedAtMs }),
    started: (attempt = 1) => logger.onJobStart?.(jobName, bullJobId, { ...run, attempt }),
    deferred: () => logger.onJobDeferred?.(jobName, bullJobId, run),
    dropped: () => logger.onJobDropped?.(jobName, bullJobId, { tenantId }),
    completed: () => logger.onJobComplete?.(jobName, bullJobId, 5, [], outcome(true)),
    failed: (finalAttempt: boolean) =>
      logger.onJobFailed?.(jobName, bullJobId, "boom", [], outcome(finalAttempt)),
    tenantRuns: () => tenantRuns({ tenantId, jobName, bullJobId }),
    operatorRuns: () => selectMany(stack.db, jobRunsTable, { jobName, bullJobId }),
  };
}

describe("the run the operator sees", () => {
  const runsOf = (bullJobId: string) => selectMany<JobRun>(stack.db, jobRunsTable, { bullJobId });
  const logLine = (level: "info" | "error", message: string) => ({
    level,
    message,
    timestamp: Temporal.Now.instant(),
  });

  test("a start stores a running run", async () => {
    await newLogger().onJobStart?.("example:job:import", "start-1", {
      triggeredById: "u-99",
      payload: JSON.stringify({ foo: 1 }),
      attempt: 1,
    });
    const expected = { jobName: "example:job:import", status: "running" };
    expect(await runsOf("start-1")).toMatchObject([
      { ...expected, triggeredById: "u-99", attempt: 1 },
    ]);
  });
  test("a completion updates that same run and stores its log lines", async () => {
    const logger = newLogger();
    await logger.onJobStart?.("example:job:export", "complete-1", {});
    const lines = [logLine("info", "started"), logLine("info", "done")];
    await logger.onJobComplete?.("example:job:export", "complete-1", 123, lines);
    const runs = await runsOf("complete-1");
    expect(runs).toMatchObject([{ status: "completed", duration: 123 }]);
    const logs = await selectMany(stack.db, jobRunLogsTable, { runId: runs[0]?.id });
    expect(logs).toMatchObject([{ level: "info" }, { level: "info" }]);
  });
  test("a failure stores the error and the log lines", async () => {
    const logger = newLogger();
    await logger.onJobStart?.("example:job:fragile", "fail-1", {});
    const lines = [logLine("error", "kaboom")];
    await logger.onJobFailed?.("example:job:fragile", "fail-1", "boom", lines);
    const runs = await runsOf("fail-1");
    expect(runs).toMatchObject([{ status: "failed", error: "boom" }]);
    const logs = await selectMany(stack.db, jobRunLogsTable, { runId: runs[0]?.id });
    expect(logs).toHaveLength(1);
  });
  test("a fractional duration is rounded to whole milliseconds", async () => {
    const logger = newLogger();
    await logger.onJobStart?.("example:job:timing", "timing-1", {});
    await logger.onJobComplete?.("example:job:timing", "timing-1", 150.5, []);
    expect(await runsOf("timing-1")).toMatchObject([{ duration: 151 }]);
  });
  test("an end without a known start invents no run", async () => {
    const before = await selectMany(stack.db, jobRunsTable);
    await newLogger().onJobComplete?.("example:job:orphan", "orphan-1", 50, []);
    await newLogger().onJobFailed?.("example:job:orphan", "orphan-2", "boom", []);
    expect(await selectMany(stack.db, jobRunsTable)).toHaveLength(before.length);
  });
  test("a restarted worker, whose run id cache is empty, completes the same run", async () => {
    await newLogger().onJobStart?.("example:job:restart", "restart-1", {});
    const [started] = await runsOf("restart-1");
    expect(started?.id).toEqual(expect.any(String));
    await newLogger().onJobComplete?.("example:job:restart", "restart-1", 42, []);
    expect(await runsOf("restart-1")).toMatchObject([{ id: started?.id, status: "completed" }]);
  });
  test("a run leaves nothing in the event store", async () => {
    const job = reportedJob();
    await job.started();
    await job.completed();
    expect(await selectMany(stack.db, eventsTable, { aggregateType: "jobRun" })).toEqual([]);
  });
});

describe("the run the tenant sees", () => {
  test("a failure with retries left is queued again, the final one is failed", async () => {
    const job = reportedJob();
    await job.queued();
    await job.started();
    expect(await job.tenantRuns()).toMatchObject([{ status: "running" }]);
    await job.failed(false);
    expect(await job.tenantRuns()).toMatchObject([{ status: "queued", startedAt: null }]);
    await job.started(2);
    await job.failed(true);
    const [failed] = await job.tenantRuns();
    expect(failed?.status).toBe("failed");
    expect(failed?.finishedAt).not.toBeNull();
  });
  test("a deferred run is queued again and leaves the operator no run", async () => {
    const job = reportedJob();
    await job.queued();
    await job.started();
    expect(await job.tenantRuns()).toMatchObject([{ status: "running" }]);
    expect(await job.operatorRuns()).toHaveLength(1);
    await job.deferred();
    expect(await job.tenantRuns()).toMatchObject([{ status: "queued", startedAt: null }]);
    expect(await job.operatorRuns()).toHaveLength(0);
  });
  test("a job queued twice, or queued after it started, stays one run", async () => {
    const job = reportedJob();
    await job.queued();
    await job.queued();
    expect(await job.tenantRuns()).toHaveLength(1);
    await job.started();
    await job.queued();
    expect(await job.tenantRuns()).toMatchObject([{ status: "running" }]);
  });
  test("a dropped queued job disappears, a running one does not", async () => {
    const waiting = reportedJob();
    await waiting.queued();
    await waiting.dropped();
    expect(await waiting.tenantRuns()).toEqual([]);
    const running = reportedJob();
    await running.started();
    await running.dropped();
    expect(await running.tenantRuns()).toMatchObject([{ status: "running" }]);
  });

  // BullMQ ids count per queue, so two tenants, or two jobs of one tenant, routinely share one.
  describe("with a BullMQ id used twice", () => {
    async function listedStatuses(user: SessionUser, jobName: string): Promise<string[]> {
      const { rows } = await stack.http.queryOk<{ rows: readonly { status: string }[] }>(
        JobQueries.tenantRuns,
        { jobName },
        user,
      );
      return rows.map((row) => row.status);
    }

    test("a tenant sees only its own run and never overwrites a foreign one", async () => {
      const [userA, userB] = [userOfNewTenant(), userOfNewTenant()];
      const jobName = "app:job:shared-id";
      const ofA = reportedJob({ user: userA, jobName, bullJobId: "7" });
      const statuses = async () => [
        await listedStatuses(userA, jobName),
        await listedStatuses(userB, jobName),
      ];
      await ofA.queued();
      await reportedJob({ user: userB, jobName, bullJobId: "7" }).queued();
      await ofA.started();
      expect(await statuses()).toEqual([["running"], ["queued"]]);
      await ofA.completed();
      expect(await statuses()).toEqual([["completed"], ["queued"]]);
      await ofA.dropped();
      expect(await listedStatuses(userB, jobName)).toEqual(["queued"]);
    });
    test("two jobs of one tenant keep separate runs", async () => {
      const user = userOfNewTenant();
      const [first, second] = ["app:job:first", "app:job:second"].map((jobName) =>
        reportedJob({ user, jobName, bullJobId: "8" }),
      );
      await first?.queued();
      await second?.queued();
      await second?.started();
      expect(await listedStatuses(user, "app:job:first")).toEqual(["queued"]);
      expect(await listedStatuses(user, "app:job:second")).toEqual(["running"]);
    });
    test("after a Redis reset the new job replaces the old finished run", async () => {
      const job = reportedJob();
      await job.queued();
      await job.started();
      await job.completed();
      expect(await job.tenantRuns()).toMatchObject([{ status: "completed" }]);
      await job.queued(Date.now() + 1_000);
      expect(await job.tenantRuns()).toMatchObject([{ status: "queued" }]);
    });
    test("a deduplicated add, which reports the finished job again, keeps its run", async () => {
      const job = reportedJob();
      const createdAtMs = Date.now() - 1_000;
      await job.queued(createdAtMs);
      await job.started();
      await job.completed();
      await job.queued(createdAtMs);
      expect(await job.tenantRuns()).toMatchObject([{ status: "completed" }]);
    });
    test("a worker that finishes before the enqueue is reported keeps its run", async () => {
      const job = reportedJob();
      await job.started();
      await job.completed();
      await job.queued();
      expect(await job.tenantRuns()).toMatchObject([{ status: "completed" }]);
    });
  });

  describe("with several runs of one subject", () => {
    const jobName = "app:job:generate-texts";
    const { tenantId } = userOfNewTenant();
    const finishedRunOf = (campaignId: string) => {
      const subject = serializeJobSubject({ campaignId });
      return { tenantId, finalAttempt: true, tenantVisibleRun: { subject } };
    };
    const runsOf = (campaignId: string) =>
      tenantRuns({ tenantId, subject: serializeJobSubject({ campaignId }) });

    test("two that finish at the same time leave one finished run", async () => {
      const logger = newLogger();
      const campaigns = Array.from({ length: 8 }, (_, index) => `race-${index}`);
      const finishes = campaigns.flatMap((campaign) => [
        logger.onJobComplete?.(jobName, `a-${campaign}`, 1, [], finishedRunOf(campaign)),
        logger.onJobComplete?.(jobName, `b-${campaign}`, 1, [], finishedRunOf(campaign)),
      ]);
      await Promise.all(finishes);
      const counts = await Promise.all(campaigns.map(async (name) => (await runsOf(name)).length));
      expect(counts).toEqual(Array(8).fill(1));
    });
    test("the one that finishes later stays, with the later end", async () => {
      const logger = newLogger();
      await logger.onJobComplete?.(jobName, "order-a", 1, [], finishedRunOf("order"));
      const [first] = await runsOf("order");
      await logger.onJobFailed?.(jobName, "order-b", "boom", [], finishedRunOf("order"));
      const rows = await runsOf("order");
      expect(rows).toMatchObject([{ status: "failed", bullJobId: "order-b" }]);
      const endOf = (run?: TenantRun) => run?.finishedAt?.epochMilliseconds ?? Number.NaN;
      expect(endOf(rows[0])).toBeGreaterThanOrEqual(endOf(first));
    });
  });
});

describe("the failure the tenant sees", () => {
  const messageKey = "app:errors.generationFailed";
  const { tenantId } = userOfNewTenant();
  const failure = (subject: string | null, key: string | null = messageKey) => ({
    tenantId,
    finalAttempt: true,
    tenantVisible: { subject, messageKey: key },
  });

  test("parallel final failures of one key leave exactly one record", async () => {
    const jobName = "app:job:raced";
    const logger = newLogger();
    const subjects = [null, '{"campaignId":"c1"}'];
    const failures = subjects.flatMap((subject) =>
      Array.from({ length: 6 }, (_, index) =>
        logger.onJobFailed?.(
          jobName,
          `${subject}-${index}`,
          "boom",
          [],
          failure(subject, `${messageKey}.${index}`),
        ),
      ),
    );
    await Promise.all(failures);
    const stored = await selectMany<{ subject: string | null }>(stack.db, tenantJobFailuresTable, {
      tenantId,
      jobName,
    });
    expect(stored.map((row) => row.subject).sort()).toEqual(subjects);
  });
  test.each([[null], ['{"campaignId":"c1"}']])(
    "the table rejects a second record for the subject %p",
    async (subject) => {
      const row = { tenantId, jobName: "app:job:unique", messageKey, subject };
      await insertOne(stack.db, tenantJobFailuresTable, row);
      await expect(insertOne(stack.db, tenantJobFailuresTable, row)).rejects.toThrow(
        /duplicate key/,
      );
    },
  );

  describe("signals", () => {
    function recordingLogger() {
      const signals: string[] = [];
      const changed = async (sourceName: string) => {
        signals.push(sourceName);
      };
      const { db, registry } = stack;
      return { signals, logger: createJobRunLogger({ db, registry, liveSources: { changed } }) };
    }

    test("a success without a failure to clear signals no failure list", async () => {
      const { logger, signals } = recordingLogger();
      await logger.onJobComplete?.("app:job:clean", "clean-1", 1, [], failure(null, null));
      expect(signals).not.toContain(TENANT_JOB_FAILURE_SOURCE);
    });
    test("a success that clears a failure signals the failure list", async () => {
      const { logger, signals } = recordingLogger();
      const jobName = "app:job:recovered";
      await logger.onJobFailed?.(jobName, "recover-1", "boom", [], failure(null));
      signals.length = 0;
      await logger.onJobComplete?.(jobName, "recover-2", 1, [], failure(null, null));
      expect(signals).toContain(TENANT_JOB_FAILURE_SOURCE);
    });
    test("a dropped job that was never queued signals no run list", async () => {
      const { logger, signals } = recordingLogger();
      await logger.onJobDropped?.("app:job:drop", "unknown-1", { tenantId });
      expect(signals).not.toContain(TENANT_JOB_RUN_SOURCE);
    });
  });
});
