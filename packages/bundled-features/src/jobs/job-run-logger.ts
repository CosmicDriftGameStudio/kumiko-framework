import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { type Registry, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { isRowLevelSecurityViolation } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type {
  JobDroppedMeta,
  JobLogEntry,
  JobMeta,
  JobOutcomeMeta,
  JobQueuedMeta,
  JobRunnerOptions,
} from "@cosmicdrift/kumiko-framework/jobs";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import type { LiveSources } from "@cosmicdrift/kumiko-types/handlers";
import { createJobRunRows } from "./job-run-rows.ts";
import {
  JOB_RUN_SOURCE,
  signalTenants,
  TENANT_JOB_FAILURE_SOURCE,
  TENANT_JOB_RUN_SOURCE,
} from "./live-sources.ts";
import {
  clearTenantJobFailure,
  dropTenantRunQueued,
  type JobRef,
  recordTenantJobFailure,
  recordTenantRunOutcome,
  recordTenantRunQueued,
  recordTenantRunStarted,
  requeueTenantRun,
} from "./tenant-job-writes.ts";

// Direct-write job-run log: onJobStart/-Complete/-Failed write
// straight into jobRunsTable / jobRunLogsTable instead of appending to the
// event store and replaying through inline projections. Before this change every run
// left two permanent `kumiko_events` rows that nothing else ever replayed
// or MSP-subscribed to — in two production apps that was ~99% of all
// events. Same tables, same shape, no event stream in between.

export type JobRunLoggerOptions = {
  readonly db: DbConnection;
  readonly registry: Registry;
  // Must be allowed to signal every tenant. Absent: the run lists refresh on the next fetch only.
  readonly liveSources?: LiveSources;
};

export type JobRunLoggerCallbacks = Pick<
  JobRunnerOptions,
  "onJobStart" | "onJobComplete" | "onJobFailed" | "onJobDeferred" | "onJobQueued" | "onJobDropped"
>;

const log = createFallbackLogger("job-run-logger");

async function isolateTenantWrite(
  write: () => Promise<void>,
  job: JobRef,
  messages: { readonly rejected: string; readonly failed: string },
): Promise<void> {
  try {
    await write();
  } catch (e) {
    if (isRowLevelSecurityViolation(e)) {
      log.error(messages.rejected, { ...job });
      return;
    }
    log.error(messages.failed, { ...job, error: e instanceof Error ? e.message : String(e) });
  }
}

// The tenant run state is an optional side write: a throw here must not
// fail the enqueue, skip the run-row write or turn a completed run into a
// BullMQ retry. A row-level-security rejection is logged louder (a missing or wrong tenant scope), never rethrown.
export async function isolateTenantRunWrite(
  write: () => Promise<void>,
  jobName: string,
  bullJobId: string,
): Promise<void> {
  const job = { jobName, bullJobId };
  await isolateTenantWrite(write, job, {
    rejected:
      "tenant job run state write rejected by row level security: missing or wrong tenant scope",
    failed: "tenant job run state write failed",
  });
}

// The tenant failure record is an optional side write: a throw here must not
// skip the run-row update or turn a completed run into a BullMQ retry. A row-level-security rejection is
// logged louder (a missing or wrong tenant scope), never rethrown.
async function isolateTenantFailureWrite(write: () => Promise<void>, job: JobRef): Promise<void> {
  await isolateTenantWrite(write, job, {
    rejected:
      "tenant job failure record write rejected by row level security: missing or wrong tenant scope",
    failed: "tenant job failure record write failed",
  });
}

export function createJobRunLogger(opts: JobRunLoggerOptions): JobRunLoggerCallbacks {
  const { db, liveSources } = opts;
  const rows = createJobRunRows(db);

  const announce = (sourceName: string, tenantId: string): Promise<void> =>
    signalTenants(liveSources, sourceName, [tenantId]);

  // A tenant write returns the tenant it changed; a failed or skipped write announces nothing.
  async function announceTenantWrite(
    sourceName: string,
    write: () => Promise<string | undefined>,
    isolate: (write: () => Promise<void>) => Promise<void>,
  ): Promise<void> {
    const changed: { tenantId?: string } = {};
    await isolate(async () => {
      const tenantId = await write();
      if (tenantId !== undefined) changed.tenantId = tenantId;
    });
    if (changed.tenantId !== undefined) await announce(sourceName, changed.tenantId);
  }

  const trackTenantRun = (job: JobRef, write: () => Promise<string | undefined>): Promise<void> =>
    announceTenantWrite(TENANT_JOB_RUN_SOURCE, write, (isolated) =>
      isolateTenantRunWrite(isolated, job.jobName, job.bullJobId),
    );

  const trackTenantFailure = (
    job: JobRef,
    write: () => Promise<string | undefined>,
  ): Promise<void> =>
    announceTenantWrite(TENANT_JOB_FAILURE_SOURCE, write, (isolated) =>
      isolateTenantFailureWrite(isolated, job),
    );

  const announceRunRows = () => announce(JOB_RUN_SOURCE, SYSTEM_TENANT_ID);

  return {
    onJobQueued: async (jobName: string, bullJobId: string, meta: JobQueuedMeta) => {
      const job = { jobName, bullJobId };
      await trackTenantRun(job, () => recordTenantRunQueued(db, job, meta));
    },

    onJobDropped: async (jobName: string, bullJobId: string, meta: JobDroppedMeta) => {
      const job = { jobName, bullJobId };
      await trackTenantRun(job, () => dropTenantRunQueued(db, job, meta));
    },

    // A deferred run is neither success nor failure: the same job id starts a fresh run later.
    onJobDeferred: async (jobName: string, bullJobId: string, meta: JobMeta) => {
      const job = { jobName, bullJobId };
      await trackTenantRun(job, () => requeueTenantRun(db, job, meta));
      if (await rows.removeDeferred(job)) await announceRunRows();
    },

    onJobStart: async (jobName: string, bullJobId: string, meta: JobMeta) => {
      const job = { jobName, bullJobId };
      await trackTenantRun(job, () => recordTenantRunStarted(db, job, meta));
      await rows.start(job, meta);
      await announceRunRows();
    },

    onJobComplete: async (
      jobName: string,
      bullJobId: string,
      duration: number,
      logs: JobLogEntry[],
      outcome?: JobOutcomeMeta,
    ) => {
      const job = { jobName, bullJobId };
      // Before the run-row write and independent of it: a successful run
      // clears the tenant's failure record even when the run row itself is
      // unreachable (the state loss rows.complete() skips).
      await trackTenantFailure(job, () => clearTenantJobFailure(db, jobName, outcome));
      await trackTenantRun(job, () => recordTenantRunOutcome(db, job, outcome, "completed"));
      if (await rows.complete(job, duration, logs)) await announceRunRows();
    },

    onJobFailed: async (
      jobName: string,
      bullJobId: string,
      error: string,
      logs: JobLogEntry[],
      outcome?: JobOutcomeMeta,
    ) => {
      const job = { jobName, bullJobId };
      // Mirror of onJobComplete: recorded independently of the run row, so a
      // tenant still learns their job failed if the row is unreachable.
      await trackTenantFailure(job, () => recordTenantJobFailure(db, jobName, outcome));
      await trackTenantRun(job, () => recordTenantRunOutcome(db, job, outcome, "failed"));
      if (await rows.fail(job, error, logs)) await announceRunRows();
    },
  };
}
