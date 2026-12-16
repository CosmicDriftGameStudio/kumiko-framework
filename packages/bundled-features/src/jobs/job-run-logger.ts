import {
  configuredPiiSubjectKms,
  encryptPiiValueForSubject,
  encryptPiiValuesForSubject,
  KeyErasedError,
  type LocalKeyKmsAdapter,
  PII_ERASED_SENTINEL,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  acquireNamespacedAdvisoryLock,
  type DbConnection,
  deleteMany,
  fetchOne,
  insertMany,
  insertOnConflictDoNothing,
  insertOne,
  selectMany,
  transaction,
  updateMany,
  upsertOnConflict,
} from "@cosmicdrift/kumiko-framework/db";
import {
  parseTenantId,
  type Registry,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import {
  isRowLevelSecurityViolation,
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type {
  JobDroppedMeta,
  JobLogEntry,
  JobMeta,
  JobOutcomeMeta,
  JobQueuedMeta,
  JobRunnerOptions,
} from "@cosmicdrift/kumiko-framework/jobs";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { runCompletedSchema, runFailedSchema, runStartedSchema } from "./events.ts";
import { parseJobInstant } from "./job-instant.ts";
import { jobRunLogsTable, jobRunsTable } from "./job-run-table.ts";
import {
  JOB_RUN_LOG_SOURCE,
  JOB_RUN_SOURCE,
  TENANT_JOB_FAILURE_SOURCE,
  TENANT_JOB_RUN_SOURCE,
} from "./live-sources.ts";
import { tenantJobFailuresTable } from "./tenant-job-failure-table.ts";
import { tenantJobRunsTable } from "./tenant-job-run-table.ts";

// Direct-write job-run log: onJobStart/-Complete/-Failed write
// straight into jobRunsTable / jobRunLogsTable instead of appending to the
// event store and replaying through inline projections. Before this change every run
// left two permanent `kumiko_events` rows that nothing else ever replayed
// or MSP-subscribed to — in two production apps that was ~99% of all
// events. Same tables, same shape, no event stream in between.
//
// BullMQ callbacks don't carry a tenantId (jobs are cross-tenant). We
// anchor every run on SYSTEM_TENANT_ID — mirrors how config system-scope
// rows use the sentinel.

export type JobRunLoggerOptions = {
  readonly db: DbConnection;
  readonly registry: Registry;
  // Announces a changed live source to one tenant's open clients. Called after the write is
  // committed; a throw is logged and never fails the callback. Absent: the lists refresh on
  // the next fetch only.
  readonly signalSource?: (sourceName: string, tenantId: string) => Promise<void>;
};

export type JobRunLoggerCallbacks = Pick<
  JobRunnerOptions,
  "onJobStart" | "onJobComplete" | "onJobFailed" | "onJobDeferred" | "onJobQueued" | "onJobDropped"
>;

// Default cap on the bullJobId → runId cache. A worker that starts jobs
// without ever seeing complete/failed callbacks (e.g. crashes mid-run)
// would otherwise leak entries indefinitely. 10k fits ~1 hour of
// high-throughput jobs; past that we evict oldest. DB-lookup recovers
// evicted entries, so correctness isn't at stake — only memory bounds.
const DEFAULT_CACHE_MAX_ENTRIES = 10_000;
// Entry TTL. A run that hangs longer than this is either a real stuck
// worker (ops should alert) or a test-environment run that never fired
// complete/failed; either way the cache entry has no value. Falls back
// to DB-lookup if actually needed.
const DEFAULT_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

// Run rows hang on SYSTEM_TENANT_ID and a null trigger is a cron/system run;
// job-run-table.ts declares whenAbsent: "tenant" for exactly that case, so the
// logger must resolve the same subject the entity chain would.
// Job callbacks run outside any request scope; the tenant tables enforce their rows per tenant, so each write
// declares the tenant it belongs to.
function inTenantScope<T>(tenantId: string, work: () => Promise<T>): Promise<T> {
  const parsed = parseTenantId(tenantId);
  if (parsed === null) {
    throw new InternalError({ message: `job run logger got a malformed tenant id "${tenantId}"` });
  }
  return runInRowLevelSecurityScope(tenantRowLevelSecurityScope(parsed), work);
}

function jobRunSubject(triggeredById: string | null): SubjectId {
  return triggeredById === null
    ? { kind: "tenant", tenantId: SYSTEM_TENANT_ID }
    : { kind: "user", userId: triggeredById };
}

// Same per-subject encryption as encryptFailureError/encryptStartedPayload,
// applied to a single value — shared so payload/message/error all go
// through the identical erased-key fallback. A key erased right before (or
// between) any of these callbacks must not blow up the write (status is
// already committed by the time logs/error land): fall back to the
// sentinel like decryptPiiValueForSubject does on the read side, instead of
// throwing and dropping the rest of the batch — or, for onJobStart, the
// whole run row.
async function encryptOrSentinel(
  kms: LocalKeyKmsAdapter,
  subject: SubjectId,
  value: string,
  field: string,
): Promise<string> {
  try {
    return await encryptPiiValueForSubject(
      kms,
      subject,
      value,
      { requestId: "jobs:job-run-logger" },
      field,
    );
  } catch (e) {
    if (!(e instanceof KeyErasedError)) throw e;
    return PII_ERASED_SENTINEL;
  }
}

// Same per-subject encryption as encryptStartedPayload, applied to each
// batched log line's `message` before insertMany into
// jobRunLogsTable — that table is unmanaged/direct-write, so there is no
// event-piiFields catalog to lean on here either. "message" is the AAD
// field name and must match the field passed to decryptStoredPiiValues on
// read (detail.query.ts) or decrypt fails loud. Absent KMS (rollout mode)
// stays plaintext. One key lookup per batch; an erased key writes the sentinel.
async function encryptLogMessages<T extends { readonly message: string }>(
  logs: readonly T[],
  triggeredById: string | null,
): Promise<T[]> {
  const kms = configuredPiiSubjectKms();
  if (!kms) return [...logs];
  let messages: string[];
  try {
    messages = await encryptPiiValuesForSubject(
      kms,
      jobRunSubject(triggeredById),
      logs.map((log) => log.message),
      { requestId: "jobs:job-run-logger" },
      "message",
    );
  } catch (e) {
    if (!(e instanceof KeyErasedError)) throw e;
    messages = logs.map(() => PII_ERASED_SENTINEL);
  }
  return logs.map((log, index) => ({ ...log, message: messages[index] ?? PII_ERASED_SENTINEL }));
}

async function insertEncryptedRunLogs(
  db: DbConnection,
  runId: string,
  triggeredById: string | null,
  logs: readonly { readonly level: string; readonly message: string; readonly timestamp: string }[],
): Promise<void> {
  // skip: empty log batch — the worker ran silent, no child rows to insert
  if (logs.length === 0) return;
  const encryptedLogs = await encryptLogMessages(logs, triggeredById);
  await insertMany(
    db,
    jobRunLogsTable,
    encryptedLogs.map((log) => ({
      runId,
      level: log.level,
      message: log.message,
      timestamp: parseJobInstant(log.timestamp),
    })),
  );
}

// Mirrors encryptFailureError for the failure-path `error` column:
// stored alongside logs[].message under the same triggering user's DEK, so
// a log/error pair from the same failed run decrypt together or erase
// together. Exported so stale-run-sweep.ts's crash-recovery write (a
// separate, per-row batch path outside onJobFailed) applies the identical
// per-subject encryption instead of writing `error` in the clear.
export async function encryptFailureError(
  error: string,
  triggeredById: string | null,
): Promise<string> {
  const kms = configuredPiiSubjectKms();
  if (!kms) return error;
  return encryptOrSentinel(kms, jobRunSubject(triggeredById), error, "error");
}

// The run-started payload can carry arbitrary user data; triggeredById
// names its owning user. No event-PII catalog involved (the
// jobRun r.defineEvent registrations were removed, so there is nothing to
// catalog) — the subject is known statically, so we encrypt directly. A null subject
// (system cron runs, recipient-less triggers) encrypts under the system
// tenant key. Absent KMS adapter stays plaintext (rollout mode, unchanged).
// A key already erased by the time the trigger lands must not fail
// the whole run-start write — sentinel like the log/error paths.
async function encryptStartedPayload(
  payload: string | null,
  triggeredById: string | null,
): Promise<string | null> {
  if (payload === null) return payload;
  const kms = configuredPiiSubjectKms();
  if (!kms) return payload;
  return encryptOrSentinel(kms, jobRunSubject(triggeredById), payload, "payload");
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

async function recordTenantJobFailure(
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

async function clearTenantJobFailure(
  db: DbConnection,
  jobName: string,
  outcome: JobOutcomeMeta | undefined,
): Promise<string | undefined> {
  const where = tenantJobFailureTarget(jobName, outcome);
  // skip: no tenant-visible target — nothing was ever recorded
  if (!where) return undefined;
  await inTenantScope(where.tenantId, () => deleteMany(db, tenantJobFailuresTable, where));
  return where.tenantId;
}

// Tenant-visible run state. One row per BullMQ job in
// store_tenant_job_runs, addressed by (tenant, job name, bullJobId): BullMQ
// ids are only unique per queue (api and worker lane both count from 1) and
// restart after a Redis reset, so the id alone must never pick a row. The
// writes below only touch rows of that triple, except pruning older finished
// rows of the same key.
type TenantRunKey = {
  readonly tenantId: string;
  readonly jobName: string;
  readonly subject: string | null;
};

function tenantRunKey(
  jobName: string,
  tenantId: string,
  subject: string | null,
): TenantRunKey | null {
  // skip: tenant-less run (cron resolves to SYSTEM_TENANT_ID) — no tenant-scoped query could read it
  if (tenantId === SYSTEM_TENANT_ID) return null;
  return { tenantId, jobName, subject };
}

async function recordTenantRunQueued(
  db: DbConnection,
  jobName: string,
  bullJobId: string,
  meta: JobQueuedMeta,
): Promise<string | undefined> {
  const key = tenantRunKey(jobName, meta.tenantId, meta.subject);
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

async function recordTenantRunStarted(
  db: DbConnection,
  jobName: string,
  bullJobId: string,
  meta: JobMeta,
): Promise<string | undefined> {
  // skip: job did not opt in to tenantVisibleRun
  if (!meta.tenantVisibleRun) return undefined;
  const key = tenantRunKey(jobName, meta.tenantVisibleRun.tenantId, meta.tenantVisibleRun.subject);
  // skip: system-tenant run, no tenant-scoped query reads it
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

async function recordTenantRunOutcome(
  db: DbConnection,
  jobName: string,
  bullJobId: string,
  outcome: JobOutcomeMeta | undefined,
  result: "completed" | "failed",
): Promise<string | undefined> {
  // skip: job did not opt in to tenantVisibleRun
  if (!outcome?.tenantVisibleRun) return undefined;
  const key = tenantRunKey(jobName, outcome.tenantId, outcome.tenantVisibleRun.subject);
  // skip: system-tenant run, no tenant-scoped query reads it
  if (!key) return undefined;
  const now = Temporal.Now.instant();
  // A failed attempt BullMQ will retry goes back to waiting: the tenant keeps
  // seeing pending work, not a failure the next attempt may still resolve.
  if (result === "failed" && !outcome.finalAttempt) {
    await markTenantRunQueued(db, key.tenantId, jobName, bullJobId, now);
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

async function requeueTenantRun(
  db: DbConnection,
  jobName: string,
  bullJobId: string,
  meta: JobMeta,
): Promise<string | undefined> {
  // skip: job did not opt in to tenantVisibleRun
  if (!meta.tenantVisibleRun) return undefined;
  const key = tenantRunKey(jobName, meta.tenantVisibleRun.tenantId, meta.tenantVisibleRun.subject);
  // skip: system-tenant run, no tenant-scoped query reads it
  if (!key) return undefined;
  await markTenantRunQueued(db, key.tenantId, jobName, bullJobId, Temporal.Now.instant());
  return key.tenantId;
}

async function markTenantRunQueued(
  db: DbConnection,
  tenantId: string,
  jobName: string,
  bullJobId: string,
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

async function dropTenantRunQueued(
  db: DbConnection,
  jobName: string,
  bullJobId: string,
  meta: JobDroppedMeta,
): Promise<string | undefined> {
  await inTenantScope(meta.tenantId, () =>
    deleteMany(db, tenantJobRunsTable, {
      tenantId: meta.tenantId,
      jobName,
      bullJobId,
      status: "queued",
    }),
  );
  return meta.tenantId;
}

const log = createFallbackLogger("job-run-logger");

async function isolateTenantWrite(
  write: () => Promise<void>,
  jobName: string,
  bullJobId: string,
  messages: { readonly rejected: string; readonly failed: string },
): Promise<void> {
  try {
    await write();
  } catch (e) {
    if (isRowLevelSecurityViolation(e)) {
      log.error(messages.rejected, { jobName, bullJobId });
      return;
    }
    log.error(messages.failed, {
      jobName,
      bullJobId,
      error: e instanceof Error ? e.message : String(e),
    });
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
  await isolateTenantWrite(write, jobName, bullJobId, {
    rejected:
      "tenant job run state write rejected by row level security: missing or wrong tenant scope",
    failed: "tenant job run state write failed",
  });
}

// The tenant failure record is an optional side write: a throw here must not
// skip the run-row update or turn a completed run into a BullMQ retry. A row-level-security rejection is
// logged louder (a missing or wrong tenant scope), never rethrown.
async function isolateTenantFailureWrite(
  write: () => Promise<void>,
  jobName: string,
  bullJobId: string,
): Promise<void> {
  await isolateTenantWrite(write, jobName, bullJobId, {
    rejected:
      "tenant job failure record write rejected by row level security: missing or wrong tenant scope",
    failed: "tenant job failure record write failed",
  });
}

export function createJobRunLogger(opts: JobRunLoggerOptions): JobRunLoggerCallbacks {
  const { db, signalSource } = opts;

  async function announce(sourceName: string, tenantId: string): Promise<void> {
    if (signalSource === undefined) return;
    try {
      await signalSource(sourceName, tenantId);
    } catch (e) {
      log.warn("live source signal could not be pushed", {
        sourceName,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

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

  const trackTenantRun = (
    jobName: string,
    bullJobId: string,
    write: () => Promise<string | undefined>,
  ): Promise<void> =>
    announceTenantWrite(TENANT_JOB_RUN_SOURCE, write, (isolated) =>
      isolateTenantRunWrite(isolated, jobName, bullJobId),
    );

  const trackTenantFailure = (
    jobName: string,
    bullJobId: string,
    write: () => Promise<string | undefined>,
  ): Promise<void> =>
    announceTenantWrite(TENANT_JOB_FAILURE_SOURCE, write, (isolated) =>
      isolateTenantFailureWrite(isolated, jobName, bullJobId),
    );

  // bullJobId → run uuid. BullMQ hands us the bullJobId on every callback,
  // but the run row is keyed by a fresh UUID we mint on start. The cache
  // threads that UUID from onJobStart through to onJobComplete/onJobFailed
  // so the completion-write lands on the same row as the start-write.
  //
  // Bounded cache (LRU-ish with TTL) — worker-crash between start and
  // complete would otherwise leak entries. DB-lookup recovers evicted
  // entries via bull_job_id on jobRunsTable.
  // triggeredById rides along with runId — resolved once at start
  // (or on cache-miss DB fallback) so onJobComplete/-Failed know the log
  // subject without an extra always-on DB round trip.
  type CacheEntry = {
    readonly runId: string;
    readonly triggeredById: string | null;
    readonly expiresAt: number;
  };
  const runIdByBullJobId = new Map<string, CacheEntry>();

  // BullMQ job ids are only unique per queue (one queue per job), so two jobs
  // can share a bullJobId; the cache and DB lookup key on both.
  function runCacheKey(jobName: string, bullJobId: string): string {
    return JSON.stringify([jobName, bullJobId]);
  }

  function cachePut(
    jobName: string,
    bullJobId: string,
    runId: string,
    triggeredById: string | null,
  ): void {
    // Enforce max-size BEFORE insert. Map iteration returns insertion
    // order, so dropping the first entry is the oldest.
    if (runIdByBullJobId.size >= DEFAULT_CACHE_MAX_ENTRIES) {
      const oldest = runIdByBullJobId.keys().next().value;
      if (oldest !== undefined) runIdByBullJobId.delete(oldest);
    }
    runIdByBullJobId.set(runCacheKey(jobName, bullJobId), {
      runId,
      triggeredById,
      expiresAt: Date.now() + DEFAULT_CACHE_TTL_MS,
    });
  }

  function cacheGet(jobName: string, bullJobId: string): CacheEntry | undefined {
    const key = runCacheKey(jobName, bullJobId);
    const entry = runIdByBullJobId.get(key);
    if (!entry) return undefined;
    if (Date.now() >= entry.expiresAt) {
      runIdByBullJobId.delete(key); // immediate cleanup on terminal callback
      return undefined;
    }
    return entry;
  }

  async function resolveRun(
    jobName: string,
    bullJobId: string,
  ): Promise<{ readonly runId: string; readonly triggeredById: string | null } | undefined> {
    const cached = cacheGet(jobName, bullJobId);
    if (cached) return { runId: cached.runId, triggeredById: cached.triggeredById };
    // A retried/deferred job id starts a fresh run row; the newest one is live.
    const [row] = await selectMany<{ id: string | number; triggeredById: string | null }>(
      db,
      jobRunsTable,
      { jobName, bullJobId },
      { orderBy: { col: "startedAt", direction: "desc" }, limit: 1 },
    );
    if (!row) return undefined;
    // buildBaseColumns's signature types `id` as `string | number` because
    // it returns both branches of the idType union. We know this table
    // was built with idType: "uuid" (see job-run-table.ts), so narrowing
    // via String() is safe runtime-wise. A proper framework-level fix
    // would overload buildBaseColumns per idType — scoped out of this
    // follow-up as its return type has four branches (with/without
    // softDelete × serial/uuid).
    const runId = String(row.id);
    const triggeredById = row.triggeredById ?? null;
    cachePut(jobName, bullJobId, runId, triggeredById);
    return { runId, triggeredById };
  }

  return {
    onJobQueued: async (jobName: string, bullJobId: string, meta: JobQueuedMeta) => {
      await trackTenantRun(jobName, bullJobId, () =>
        recordTenantRunQueued(db, jobName, bullJobId, meta),
      );
    },

    onJobDropped: async (jobName: string, bullJobId: string, meta: JobDroppedMeta) => {
      await trackTenantRun(jobName, bullJobId, () =>
        dropTenantRunQueued(db, jobName, bullJobId, meta),
      );
    },

    // A deferred run is neither success nor failure: the same job id starts a fresh run later.
    onJobDeferred: async (jobName: string, bullJobId: string, meta: JobMeta) => {
      await trackTenantRun(jobName, bullJobId, () =>
        requeueTenantRun(db, jobName, bullJobId, meta),
      );
      const resolved = await resolveRun(jobName, bullJobId);
      // skip: run row already gone (cache evicted and row unreachable)
      if (!resolved) return;
      await deleteMany(db, jobRunsTable, { id: resolved.runId });
      runIdByBullJobId.delete(runCacheKey(jobName, bullJobId));
      await announce(JOB_RUN_SOURCE, SYSTEM_TENANT_ID);
    },

    onJobStart: async (jobName: string, bullJobId: string, meta: JobMeta) => {
      await trackTenantRun(jobName, bullJobId, () =>
        recordTenantRunStarted(db, jobName, bullJobId, meta),
      );
      const runId = generateId();
      const triggeredById = meta.triggeredById ?? null;
      cachePut(jobName, bullJobId, runId, triggeredById);
      // Parse against the registered schema so out-of-dispatcher writes
      // get the same validation guarantee as ctx.events.append. A shape
      // drift between feature + logger fails loudly at the source
      // instead of silently landing on the table.
      const payload = runStartedSchema.parse({
        jobName,
        bullJobId,
        status: "running",
        payload: meta.payload ?? null,
        triggeredById,
        startedAt: Temporal.Now.instant().toString(),
        attempt: meta.attempt ?? 1,
      });
      const encryptedPayload = await encryptStartedPayload(payload.payload, payload.triggeredById);
      await insertOne(db, jobRunsTable, {
        id: runId,
        tenantId: SYSTEM_TENANT_ID,
        insertedById: "system",
        jobName: payload.jobName,
        bullJobId: payload.bullJobId,
        status: payload.status,
        payload: encryptedPayload,
        attempt: payload.attempt,
        startedAt: parseJobInstant(payload.startedAt),
        triggeredById: payload.triggeredById,
      });
      await announce(JOB_RUN_SOURCE, SYSTEM_TENANT_ID);
    },

    onJobComplete: async (
      jobName: string,
      bullJobId: string,
      duration: number,
      logs: JobLogEntry[],
      outcome?: JobOutcomeMeta,
    ) => {
      // Before the run-row write and independent of it: a successful run
      // clears the tenant's failure record even when the run row itself is
      // unreachable (the state-loss return below).
      await trackTenantFailure(jobName, bullJobId, () =>
        clearTenantJobFailure(db, jobName, outcome),
      );
      await trackTenantRun(jobName, bullJobId, () =>
        recordTenantRunOutcome(db, jobName, bullJobId, outcome, "completed"),
      );
      const resolved = await resolveRun(jobName, bullJobId);
      // skip: state loss between start + complete (worker restart, cache
      // evicted AND DB has no matching bull_job_id). Rare edge case; we
      // drop the completion write rather than forging a run row from
      // scratch — forensics still has the original BullMQ lifecycle.
      if (!resolved) return;
      const { runId, triggeredById } = resolved;
      const payload = runCompletedSchema.parse({
        duration,
        finishedAt: Temporal.Now.instant().toString(),
        logs: logs.map((l) => ({
          level: l.level,
          message: l.message,
          timestamp: l.timestamp.toString(),
        })),
      });
      await updateMany(
        db,
        jobRunsTable,
        {
          status: "completed",
          // Clear stale-sweep error if the run finished after being marked failed.
          error: null,
          // integer column — match onJobFailed's Math.round so fractional
          // BullMQ timings don't trip Postgres integer syntax.
          duration: Math.round(payload.duration),
          finishedAt: parseJobInstant(payload.finishedAt),
          modifiedAt: Temporal.Now.instant(),
          modifiedById: "system",
        },
        { id: runId },
      );
      await insertEncryptedRunLogs(db, runId, triggeredById, payload.logs);
      runIdByBullJobId.delete(runCacheKey(jobName, bullJobId)); // immediate cleanup on terminal callback
      await announce(JOB_RUN_LOG_SOURCE, SYSTEM_TENANT_ID);
      await announce(JOB_RUN_SOURCE, SYSTEM_TENANT_ID);
    },

    onJobFailed: async (
      jobName: string,
      bullJobId: string,
      error: string,
      logs: JobLogEntry[],
      outcome?: JobOutcomeMeta,
    ) => {
      // Mirror of onJobComplete: recorded independently of the run row, so a
      // tenant still learns their job failed if the row is unreachable.
      await trackTenantFailure(jobName, bullJobId, () =>
        recordTenantJobFailure(db, jobName, outcome),
      );
      await trackTenantRun(jobName, bullJobId, () =>
        recordTenantRunOutcome(db, jobName, bullJobId, outcome, "failed"),
      );
      const resolved = await resolveRun(jobName, bullJobId);
      // skip: same rare state-loss case as in onJobComplete — drop the
      // failure write rather than forge a run row from scratch.
      if (!resolved) return;
      const { runId, triggeredById } = resolved;
      // Read started_at off the row so we can compute duration
      // symmetrically to onJobComplete (which gets duration from the
      // worker). The row already has started_at from onJobStart.
      const row = await fetchOne<{ startedAt: Temporal.Instant }>(db, jobRunsTable, { id: runId });
      const now = Temporal.Now.instant();
      const duration = row
        ? Math.round(Number(now.since(row.startedAt).total({ unit: "millisecond" })))
        : 0;
      const payload = runFailedSchema.parse({
        duration,
        finishedAt: now.toString(),
        error,
        logs: logs.map((l) => ({
          level: l.level,
          message: l.message,
          timestamp: l.timestamp.toString(),
        })),
      });
      const encryptedError = await encryptFailureError(payload.error, triggeredById);
      await updateMany(
        db,
        jobRunsTable,
        {
          status: "failed",
          error: encryptedError,
          duration: payload.duration,
          finishedAt: parseJobInstant(payload.finishedAt),
          modifiedAt: now,
          modifiedById: "system",
        },
        { id: runId },
      );
      await insertEncryptedRunLogs(db, runId, triggeredById, payload.logs);
      runIdByBullJobId.delete(runCacheKey(jobName, bullJobId)); // immediate cleanup on terminal callback
      await announce(JOB_RUN_LOG_SOURCE, SYSTEM_TENANT_ID);
      await announce(JOB_RUN_SOURCE, SYSTEM_TENANT_ID);
    },
  };
}
