import {
  type DbConnection,
  deleteMany,
  fetchOne,
  insertOne,
  selectMany,
  updateMany,
} from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import type { JobLogEntry, JobMeta } from "@cosmicdrift/kumiko-framework/jobs";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { runCompletedSchema, runFailedSchema, runStartedSchema } from "./events.ts";
import { parseJobInstant } from "./job-instant.ts";
import {
  encryptFailureError,
  encryptStartedPayload,
  insertEncryptedRunLogs,
} from "./job-run-encryption.ts";
import { jobRunsTable } from "./job-run-table.ts";
import type { JobRef } from "./tenant-job-writes.ts";

// BullMQ callbacks don't carry a tenantId (jobs are cross-tenant). We
// anchor every run on SYSTEM_TENANT_ID — mirrors how config system-scope
// rows use the sentinel.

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

type ResolvedRun = { readonly runId: string; readonly triggeredById: string | null };

function serializedLogs(logs: readonly JobLogEntry[]) {
  return logs.map((l) => ({
    level: l.level,
    message: l.message,
    timestamp: l.timestamp.toString(),
  }));
}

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
function createRunCache(db: DbConnection) {
  const runIdByBullJobId = new Map<string, ResolvedRun & { readonly expiresAt: number }>();

  // BullMQ job ids are only unique per queue (one queue per job), so two jobs
  // can share a bullJobId; the cache and DB lookup key on both.
  const runCacheKey = ({ jobName, bullJobId }: JobRef) => JSON.stringify([jobName, bullJobId]);

  function put(job: JobRef, run: ResolvedRun): void {
    // Enforce max-size BEFORE insert. Map iteration returns insertion
    // order, so dropping the first entry is the oldest.
    if (runIdByBullJobId.size >= DEFAULT_CACHE_MAX_ENTRIES) {
      const oldest = runIdByBullJobId.keys().next().value;
      if (oldest !== undefined) runIdByBullJobId.delete(oldest);
    }
    runIdByBullJobId.set(runCacheKey(job), {
      ...run,
      expiresAt: Date.now() + DEFAULT_CACHE_TTL_MS,
    });
  }

  function cached(job: JobRef): ResolvedRun | undefined {
    const key = runCacheKey(job);
    const entry = runIdByBullJobId.get(key);
    if (!entry) return undefined;
    if (Date.now() >= entry.expiresAt) {
      runIdByBullJobId.delete(key); // immediate cleanup on terminal callback
      return undefined;
    }
    return { runId: entry.runId, triggeredById: entry.triggeredById };
  }

  async function resolve(job: JobRef): Promise<ResolvedRun | undefined> {
    const hit = cached(job);
    if (hit) return hit;
    // A retried/deferred job id starts a fresh run row; the newest one is live.
    const [row] = await selectMany<{ id: string | number; triggeredById: string | null }>(
      db,
      jobRunsTable,
      { jobName: job.jobName, bullJobId: job.bullJobId },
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
    const run = { runId: String(row.id), triggeredById: row.triggeredById ?? null };
    put(job, run);
    return run;
  }

  return { put, resolve, forget: (job: JobRef) => runIdByBullJobId.delete(runCacheKey(job)) };
}

// The writers below answer false when there was no run row to write.
export function createJobRunRows(db: DbConnection) {
  const runs = createRunCache(db);

  async function start(job: JobRef, meta: JobMeta): Promise<void> {
    const runId = generateId();
    const triggeredById = meta.triggeredById ?? null;
    runs.put(job, { runId, triggeredById });
    // Parse against the registered schema so out-of-dispatcher writes
    // get the same validation guarantee as ctx.events.append. A shape
    // drift between feature + logger fails loudly at the source
    // instead of silently landing on the table.
    const payload = runStartedSchema.parse({
      ...job,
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
  }

  async function removeDeferred(job: JobRef): Promise<boolean> {
    const resolved = await runs.resolve(job);
    // skip: run row already gone (cache evicted and row unreachable)
    if (!resolved) return false;
    await deleteMany(db, jobRunsTable, { id: resolved.runId });
    runs.forget(job);
    return true;
  }

  async function writeOutcome(
    job: JobRef,
    { runId, triggeredById }: ResolvedRun,
    columns: Readonly<Record<string, unknown>>,
    logs: ReturnType<typeof serializedLogs>,
  ): Promise<void> {
    await updateMany(db, jobRunsTable, { ...columns, modifiedById: "system" }, { id: runId });
    await insertEncryptedRunLogs(db, runId, triggeredById, logs);
    runs.forget(job); // immediate cleanup on terminal callback
  }

  async function complete(job: JobRef, duration: number, logs: JobLogEntry[]): Promise<boolean> {
    const resolved = await runs.resolve(job);
    // skip: state loss between start + complete (worker restart, cache
    // evicted AND DB has no matching bull_job_id). Rare edge case; we
    // drop the completion write rather than forging a run row from
    // scratch — forensics still has the original BullMQ lifecycle.
    if (!resolved) return false;
    const payload = runCompletedSchema.parse({
      duration,
      finishedAt: Temporal.Now.instant().toString(),
      logs: serializedLogs(logs),
    });
    const columns = {
      status: "completed",
      // Clear stale-sweep error if the run finished after being marked failed.
      error: null,
      // integer column — match fail()'s Math.round so fractional
      // BullMQ timings don't trip Postgres integer syntax.
      duration: Math.round(payload.duration),
      finishedAt: parseJobInstant(payload.finishedAt),
      modifiedAt: Temporal.Now.instant(),
    };
    await writeOutcome(job, resolved, columns, payload.logs);
    return true;
  }

  async function fail(job: JobRef, error: string, logs: JobLogEntry[]): Promise<boolean> {
    const resolved = await runs.resolve(job);
    // skip: same rare state-loss case as in complete() — drop the
    // failure write rather than forge a run row from scratch.
    if (!resolved) return false;
    // Read started_at off the row so we can compute duration
    // symmetrically to complete() (which gets duration from the
    // worker). The row already has started_at from start().
    const row = await fetchOne<{ startedAt: Temporal.Instant }>(db, jobRunsTable, {
      id: resolved.runId,
    });
    const now = Temporal.Now.instant();
    const duration = row
      ? Math.round(Number(now.since(row.startedAt).total({ unit: "millisecond" })))
      : 0;
    const payload = runFailedSchema.parse({
      duration,
      finishedAt: now.toString(),
      error,
      logs: serializedLogs(logs),
    });
    const columns = {
      status: "failed",
      error: await encryptFailureError(payload.error, resolved.triggeredById),
      duration: payload.duration,
      finishedAt: parseJobInstant(payload.finishedAt),
      modifiedAt: now,
    };
    await writeOutcome(job, resolved, columns, payload.logs);
    return true;
  }

  return { start, removeDeferred, complete, fail };
}
