import {
  acquireNamespacedAdvisoryLock,
  type DbConnection,
  deleteMany,
  insertOnConflictDoNothing,
  insertOne,
  transaction,
  updateMany,
  upsertOnConflict,
} from "@cosmicdrift/kumiko-framework/db";
import { parseTenantId, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type {
  JobDroppedMeta,
  JobMeta,
  JobOutcomeMeta,
  JobQueuedMeta,
} from "@cosmicdrift/kumiko-framework/jobs";
import { tenantJobFailuresTable } from "./tenant-job-failure-table.ts";
import { tenantJobRunsTable } from "./tenant-job-run-table.ts";

// Job callbacks run outside any request scope; the tenant tables enforce their rows per tenant, so each write
// declares the tenant it belongs to.
function inTenantScope<T>(tenantId: string, work: () => Promise<T>): Promise<T> {
  const parsed = parseTenantId(tenantId);
  if (parsed === null) {
    throw new InternalError({ message: `job run logger got a malformed tenant id "${tenantId}"` });
  }
  return runInRowLevelSecurityScope(tenantRowLevelSecurityScope(parsed), work);
}

// pg_advisory_xact_lock namespace (int4): 'tjfl' as ASCII, disjoint from the
// framework's other fixed advisory-lock keys.
const TENANT_JOB_FAILURE_LOCK_NAMESPACE = 0x746a666c;
// 'tjrl': serialises the finished-row write + prune per tenant run key.
const TENANT_JOB_RUN_LOCK_NAMESPACE = 0x746a726c;
const TENANT_RUN_CONFLICT_KEYS = ["tenantId", "jobName", "bullJobId"] as const;

// Which row the tenant-visible failure record lives in: one per
// (tenant, job, subject), so the next outcome of the same work replaces or
// clears it. `subject` is null for a job that declares no subjectFields.
// Null target = nothing to write or clear: the job did not opt in, the run
// was tenant-less (cron resolves to SYSTEM_TENANT_ID, where no tenant-scoped
// query could ever read the row), or the caller passes no outcome at all.
function tenantJobFailureTarget(
  jobName: string,
  outcome: JobOutcomeMeta | undefined,
): { tenantId: string; jobName: string; subject: string | null } | null {
  if (!outcome?.tenantVisible || outcome.tenantId === SYSTEM_TENANT_ID) return null;
  return { tenantId: outcome.tenantId, jobName, subject: outcome.tenantVisible.subject };
}

export async function recordTenantJobFailure(
  db: DbConnection,
  jobName: string,
  outcome: JobOutcomeMeta | undefined,
): Promise<string | undefined> {
  const where = tenantJobFailureTarget(jobName, outcome);
  const messageKey = outcome?.tenantVisible?.messageKey;
  // skip: no tenant-visible target, or an attempt BullMQ may still retry — a
  // non-final failure must not show the tenant a failure the next attempt
  // may still resolve.
  if (!where || !messageKey || outcome?.finalAttempt !== true) return undefined;
  // Delete-then-insert under a per-key lock instead of an upsert: the two
  // partial unique indexes (subject NULL vs. set) are no ON CONFLICT target.
  // The lock makes the later of two racing final failures replace the earlier
  // one; the indexes are the backstop against any writer that skips the lock.
  await inTenantScope(where.tenantId, () =>
    transaction(db, async (tx) => {
      await acquireNamespacedAdvisoryLock(
        tx,
        TENANT_JOB_FAILURE_LOCK_NAMESPACE,
        JSON.stringify([where["tenantId"], where["jobName"], where["subject"]]),
      );
      await deleteMany(tx, tenantJobFailuresTable, where);
      await insertOne(tx, tenantJobFailuresTable, {
        ...where,
        messageKey,
        failedAt: Temporal.Now.instant(),
      });
    }),
  );
  return where.tenantId;
}

export async function clearTenantJobFailure(
  db: DbConnection,
  jobName: string,
  outcome: JobOutcomeMeta | undefined,
): Promise<string | undefined> {
  const where = tenantJobFailureTarget(jobName, outcome);
  // skip: no tenant-visible target — nothing was ever recorded
  if (!where) return undefined;
  const deleted = await inTenantScope(where.tenantId, () =>
    deleteMany(db, tenantJobFailuresTable, where),
  );
  return deleted > 0 ? where.tenantId : undefined;
}

// Tenant-visible run state. One row per BullMQ job in
// store_tenant_job_runs, addressed by (tenant, job name, bullJobId): BullMQ
// ids are only unique per queue (api and worker lane both count from 1) and
// restart after a Redis reset, so the id alone must never pick a row. The
// writes below only touch rows of that triple, except pruning older finished
// rows of the same key.
export type JobRef = { readonly jobName: string; readonly bullJobId: string };

type TenantRunKey = {
  readonly tenantId: string;
  readonly jobName: string;
  readonly subject: string | null;
};

// Null: the job did not opt in to tenantVisibleRun, or the run is tenant-less (cron resolves to
// SYSTEM_TENANT_ID), which no tenant-scoped query could read.
function tenantRunKey(
  jobName: string,
  run: { readonly tenantId: string; readonly subject: string | null } | undefined,
): TenantRunKey | null {
  if (!run || run.tenantId === SYSTEM_TENANT_ID) return null;
  return { tenantId: run.tenantId, jobName, subject: run.subject };
}

export async function recordTenantRunQueued(
  db: DbConnection,
  { jobName, bullJobId }: JobRef,
  meta: JobQueuedMeta,
): Promise<string | undefined> {
  const key = tenantRunKey(jobName, meta);
  // skip: system-tenant run, no tenant-scoped query reads it
  if (!key) return undefined;
  const now = Temporal.Now.instant();
  await inTenantScope(key.tenantId, () =>
    transaction(db, async (tx) => {
      // A finished row under the same id is left over from before a Redis reset
      // (ids restart at 1), not this job. Only rows queued before this BullMQ job
      // was created qualify: a fast worker can finish before the hook runs (no
      // queuedAt), and a deduplicated add of an already finished job re-announces
      // it with a creation time older than its own row. Both rows must stay.
      await deleteMany(tx, tenantJobRunsTable, {
        tenantId: key.tenantId,
        jobName,
        bullJobId,
        status: { in: ["completed", "failed"] },
        queuedAt: { lt: Temporal.Instant.fromEpochMilliseconds(meta.jobCreatedAtMs) },
      });
      // DO NOTHING: a fast worker can report the start before this enqueue hook
      // returns, and a repeated jobId (debounce, fan-out dedup) is the same job.
      await insertOnConflictDoNothing(
        tx,
        tenantJobRunsTable,
        { ...key, bullJobId, status: "queued", queuedAt: now, updatedAt: now },
        { conflictKeys: [...TENANT_RUN_CONFLICT_KEYS] },
      );
    }),
  );
  return key.tenantId;
}

export async function recordTenantRunStarted(
  db: DbConnection,
  { jobName, bullJobId }: JobRef,
  meta: JobMeta,
): Promise<string | undefined> {
  const key = tenantRunKey(jobName, meta.tenantVisibleRun);
  // skip: no tenant-visible run
  if (!key) return undefined;
  const now = Temporal.Now.instant();
  await inTenantScope(key.tenantId, () =>
    upsertOnConflict(
      db,
      tenantJobRunsTable,
      { ...key, bullJobId, status: "running", startedAt: now, updatedAt: now },
      {
        conflictKeys: [...TENANT_RUN_CONFLICT_KEYS],
        update: { status: "running", startedAt: now, finishedAt: null, updatedAt: now },
      },
    ),
  );
  return key.tenantId;
}

export async function recordTenantRunOutcome(
  db: DbConnection,
  { jobName, bullJobId }: JobRef,
  outcome: JobOutcomeMeta | undefined,
  result: "completed" | "failed",
): Promise<string | undefined> {
  // skip: job did not opt in to tenantVisibleRun
  if (!outcome?.tenantVisibleRun) return undefined;
  const { subject } = outcome.tenantVisibleRun;
  const key = tenantRunKey(jobName, { tenantId: outcome.tenantId, subject });
  // skip: system-tenant run, no tenant-scoped query reads it
  if (!key) return undefined;
  const now = Temporal.Now.instant();
  // A failed attempt BullMQ will retry goes back to waiting: the tenant keeps
  // seeing pending work, not a failure the next attempt may still resolve.
  if (result === "failed" && !outcome.finalAttempt) {
    await markTenantRunQueued(db, key.tenantId, { jobName, bullJobId }, now);
    // skip: retry pending, the row stays active until the final attempt
    return key.tenantId;
  }
  // One transaction: a reader never sees the new finished row next to the
  // one it replaces. The per-key lock keeps two runs of the same subject that
  // finish together from each missing the other's uncommitted row and leaving
  // both behind.
  await inTenantScope(key.tenantId, () =>
    transaction(db, async (tx) => {
      await acquireNamespacedAdvisoryLock(
        tx,
        TENANT_JOB_RUN_LOCK_NAMESPACE,
        JSON.stringify([key.tenantId, key.jobName, key.subject]),
      );
      // Read under the lock: the run that finishes last in lock order must also carry the
      // latest finishedAt, otherwise a stale timestamp makes it the row that gets pruned.
      const finishedAt = Temporal.Now.instant();
      await upsertOnConflict(
        tx,
        tenantJobRunsTable,
        { ...key, bullJobId, status: result, finishedAt, updatedAt: finishedAt },
        {
          conflictKeys: [...TENANT_RUN_CONFLICT_KEYS],
          update: { status: result, finishedAt, updatedAt: finishedAt },
        },
      );
      await deleteMany(tx, tenantJobRunsTable, {
        ...key,
        status: { in: ["completed", "failed"] },
        bullJobId: { ne: bullJobId },
      });
    }),
  );
  return key.tenantId;
}

export async function requeueTenantRun(
  db: DbConnection,
  { jobName, bullJobId }: JobRef,
  meta: JobMeta,
): Promise<string | undefined> {
  const key = tenantRunKey(jobName, meta.tenantVisibleRun);
  // skip: no tenant-visible run
  if (!key) return undefined;
  await markTenantRunQueued(db, key.tenantId, { jobName, bullJobId }, Temporal.Now.instant());
  return key.tenantId;
}

async function markTenantRunQueued(
  db: DbConnection,
  tenantId: string,
  { jobName, bullJobId }: JobRef,
  updatedAt: Temporal.Instant,
): Promise<void> {
  await inTenantScope(tenantId, () =>
    updateMany(
      db,
      tenantJobRunsTable,
      { status: "queued", startedAt: null, finishedAt: null, updatedAt },
      { tenantId, jobName, bullJobId },
    ),
  );
}

export async function dropTenantRunQueued(
  db: DbConnection,
  { jobName, bullJobId }: JobRef,
  meta: JobDroppedMeta,
): Promise<string | undefined> {
  const dropped = await inTenantScope(meta.tenantId, () =>
    deleteMany(db, tenantJobRunsTable, {
      tenantId: meta.tenantId,
      jobName,
      bullJobId,
      status: "queued",
    }),
  );
  return dropped > 0 ? meta.tenantId : undefined;
}
