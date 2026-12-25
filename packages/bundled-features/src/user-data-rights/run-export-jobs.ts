import { createFallbackLogger, type Logger } from "@cosmicdrift/kumiko-framework/logging";
// Async export-job worker — a pure pipeline function.
//
// A pass (maintenance job and on-request job in jobs.ts) processes all
// pending jobs. Each job is claimed with optimistic locking through the version
// column: when two worker replicas pick the same job, the second one gets a
// VersionConflictError and skips it. The export bundle is built by
// run-user-export.ts, which also owns the cross-tenant iteration over the
// user's memberships. The requesting tenant's compliance profile supplies
// exportDownloadTtl for expiresAt, and the storage provider is resolved per
// tenant (S3 or local). The ZIP is streamed into storage atomically (tmp+rename
// locally, multipart upload on S3), so a throw anywhere in the pipeline marks
// the job failed without leaving a half-written ZIP at the final path.
//
// Before pickup, a stale pass fails running jobs whose
// startedAt + exportStaleTimeoutMinutes lies in the past, so worker crashes,
// OOM kills and replica restarts do not leave jobs stuck in running.
//
// A final cleanup pass deletes downloadStorageKeys past
// expiresAt + exportStorageCleanupGraceHours, so expired ZIPs do not stay in
// storage indefinitely.

import { addDurationSpec } from "@cosmicdrift/kumiko-framework/compliance";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { createEventStoreExecutor, fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type {
  EscapeHatchAuditSink,
  Registry,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  createZipStream,
  type FileStorageProvider,
  tenantExportPrefix,
  type ZipEntry,
} from "@cosmicdrift/kumiko-framework/files";
import type { MetricsHandle } from "@cosmicdrift/kumiko-framework/observability";
import type { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import type { ConfigResolver } from "@cosmicdrift/kumiko-types/config";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { resolveProfileForTenant } from "../compliance-profiles/index.ts";
import {
  MISSING_DOWNLOAD_URL_MESSAGE,
  notifyExportFailed,
  notifyExportReady,
} from "./export-job-mails.ts";
import { failExportJob, systemTenantDb, updateExportJob } from "./export-job-updates.ts";
import { storageCleanupPass } from "./export-storage-cleanup.ts";
import { isExportSubjectErased } from "./lib/export-subject-erased.ts";
import { runUserExport, type UserExportBundle } from "./run-user-export.ts";
import { exportDownloadTokenEntity, exportDownloadTokensTable } from "./schema/download-token.ts";
import { EXPORT_JOB_STATUS, exportJobsTable } from "./schema/export-job.ts";
import { generateDownloadToken } from "./token-helpers.ts";

type Instant = InstanceType<ReturnType<typeof getTemporal>["Instant"]>;

const exportJobsLog = createFallbackLogger("user-data-rights:run-export-jobs");

// errorMessage of a job ended because its user was erased (forget run or worker check).
export const EXPORT_JOB_ERROR_USER_ERASED = "cancelled: user erased";

// Separate event-store executor for download tokens. `crud.create` emits
// `exportDownloadToken.created` and synchronously updates
// `read_export_download_tokens`; direct inserts would bypass that projection.
//
// Exported because the download handler uses tokenCrud.update for audit fields
// while preserving event-store consistency.
export const tokenCrud = createEventStoreExecutor(
  exportDownloadTokensTable,
  exportDownloadTokenEntity,
  { entityName: "export-download-token" },
);

/**
 * Done-path notification; the plain token stays ephemeral (never stored in the database or event store).
 * After a failed send, flip the job back to pending and keep the token row (an eventless read-side
 * delete collides with projection rebuilds): the next run rotates the token in place.
 */
export type SendExportReadyEmailFn = (args: {
  readonly userId: string;
  readonly userEmail: string;
  /** Stored user.locale (free-form, e.g. "de"/"en"/"de-DE"/null) — lets the
   *  default mailer render in the recipient's language. */
  readonly userLocale: string | null;
  readonly userTimeZone?: string | null;
  /** ISO instant the export was asked for. */
  readonly requestedAt?: string;
  readonly tenantId: TenantId;
  readonly jobId: string;
  readonly downloadUrl: string;
  readonly expiresAt: string;
  readonly bytesWritten: number | null;
}) => Promise<void>;

export type SendExportFailedEmailFn = (args: {
  readonly userId: string;
  readonly userEmail: string;
  readonly userLocale: string | null;
  readonly userTimeZone?: string | null;
  /** ISO instant the export was asked for. */
  readonly requestedAt?: string;
  readonly tenantId: TenantId;
  readonly jobId: string;
  readonly errorMessage: string;
}) => Promise<void>;

export interface RunExportJobsArgs {
  readonly db: DbConnection;
  readonly registry: Registry;
  /**
   * Builds a storage provider for a tenant. The application supplies the
   * `createFileProviderForTenant` resolver so the worker does not depend on
   * HandlerContext.
   */
  readonly buildStorageProvider: (tenantId: TenantId) => Promise<FileStorageProvider>;
  /** Resolves the tenant's zone for a recipient without a profile zone; absent = UTC. */
  readonly configResolver?: ConfigResolver;
  /** Injected time lets tests avoid mocking the system clock. */
  readonly now: Instant;

  /**
   * Optional notification on the done transition. When absent, callers can
   * poll `export-status.query` and let the user trigger the download.
   */
  readonly sendExportReadyEmail?: SendExportReadyEmailFn;
  /** Optional notification on the failed transition. */
  readonly sendExportFailedEmail?: SendExportFailedEmailFn;
  /**
   * Base URL for the magic link, for example
   * "https://app.example.com/user-export/by-token". The worker appends the
   * token as a URL fragment rather than a query parameter. Required when
   * `sendExportReadyEmail` is provided.
   */
  readonly appExportDownloadUrl?: string;

  // Sourced from the owning job's ctx (_escapeHatchAuditSink,
  // systemUser.id); threaded into runUserExport's per-hook TenantDb.
  readonly escapeHatchAuditSink?: EscapeHatchAuditSink;
  readonly escapeHatchAuditLog?: Logger;
  readonly actor?: string;

  /**
   * Reports EXPORT_CLEANUP_BACKLOG_AGE_METRIC after the storage-cleanup
   * pass. Optional so callers without an observability provider still work.
   */
  readonly metrics?: MetricsHandle;
}

export interface ExportJobError {
  readonly jobId: string;
  readonly userId: string;
  readonly phase: "claim" | "bundle" | "zip-write" | "complete";
  readonly message: string;
}

export interface RunExportJobsResult {
  /** IDs of jobs transitioned from pending to done in this pass. */
  readonly completedJobIds: readonly string[];
  /** IDs of jobs transitioned from pending to failed in this pass. */
  readonly failedJobIds: readonly string[];
  /** IDs of stuck running jobs transitioned to failed by stale detection. */
  readonly staleFailedJobIds: readonly string[];
  /** IDs of jobs whose downloadStorageKey was deleted during cleanup. */
  readonly cleanedJobIds: readonly string[];
  readonly errors: readonly ExportJobError[];
  /**
   * Plain tokens for jobs completed in this pass, keyed by job ID. These
   * values are passed to the notification hook only in memory and are never
   * persisted; after the run, the download endpoint can verify only the
   * corresponding database hash.
   */
  readonly tokenByJobId: ReadonlyMap<string, string>;
}

type TenantProfileLookup = (tenantId: TenantId) => ReturnType<typeof resolveProfileForTenant>;

// One run's arguments; `buildStorageProvider` and `profileFor` are cached per tenant.
export type ExportPass = RunExportJobsArgs & { readonly profileFor: TenantProfileLookup };

// One lookup per tenant and run: a pass otherwise resolves the same tenant once per job.
// Only resolved values are cached, so a failed lookup is retried by the next candidate.
function cachePerTenant<T>(
  load: (tenantId: TenantId) => Promise<T>,
): (tenantId: TenantId) => Promise<T> {
  const resolved = new Map<TenantId, T>();
  return async (tenantId) => {
    const hit = resolved.get(tenantId);
    if (hit !== undefined) return hit;
    const value = await load(tenantId);
    resolved.set(tenantId, value);
    return value;
  };
}

export async function runExportJobs(args: RunExportJobsArgs): Promise<RunExportJobsResult> {
  const { db } = args;
  const pass: ExportPass = {
    ...args,
    buildStorageProvider: cachePerTenant(args.buildStorageProvider),
    profileFor: cachePerTenant((tenantId) => resolveProfileForTenant({ db, tenantId })),
  };

  // Validate this configuration before the pass loop so a missing URL is not
  // swallowed by the per-job try/catch. Callback failures are best-effort, but
  // this is a hard application configuration error.
  if (args.sendExportReadyEmail && args.appExportDownloadUrl === undefined) {
    throw new Error(MISSING_DOWNLOAD_URL_MESSAGE);
  }

  // Before pickup, so a new run recovers jobs left behind by an earlier crash.
  const staleFailedJobIds = await staleDetectionPass(pass);
  const processed = await processPendingJobs(pass);
  const cleanedJobIds = await storageCleanupPass(pass);

  return { ...processed, staleFailedJobIds, cleanedJobIds };
}

async function processPendingJobs(pass: ExportPass) {
  const completedJobIds: string[] = [];
  const failedJobIds: string[] = [];
  const errors: ExportJobError[] = [];
  const tokenByJobId = new Map<string, string>();

  for (const job of await fetchPendingJobs(pass.db)) {
    let outcome: ProcessOutcome;
    try {
      outcome = await processJob(pass, job);
    } catch {
      // Pre-claim and claim errors (erased check, version-checked claim) skip only this job: the
      // job stays pending for the next run, and the remaining jobs and the cleanup pass still run.
      // Only the job id is logged, a driver error message can carry the user id.
      exportJobsLog.warn("pending export job skipped after an unexpected error", { jobId: job.id });
      continue;
    }
    if (outcome.kind === "done") {
      completedJobIds.push(job.id);
      // Keep the plain token only in memory for downstream callbacks; never put it
      // in logs, telemetry, or jobRunsTable.
      tokenByJobId.set(job.id, outcome.tokenPlain);
      await notifyExportReady(pass, job, outcome);
    } else if (outcome.kind === "failed") {
      failedJobIds.push(job.id);
      errors.push(outcome.error);
      await notifyExportFailed(pass, job, outcome.error.message);
    }
  }

  return { completedJobIds, failedJobIds, errors, tokenByJobId };
}

export interface JobRow {
  readonly id: string;
  readonly version: number;
  readonly userId: string;
  readonly requestedFromTenantId: TenantId;
  readonly requestedAt: Instant;
}

async function fetchPendingJobs(db: DbConnection): Promise<readonly JobRow[]> {
  return selectMany<JobRow>(
    db,
    exportJobsTable,
    { status: EXPORT_JOB_STATUS.Pending },
    {
      orderBy: { col: "requestedAt", direction: "asc" },
    },
  );
}

export type DoneExport = {
  kind: "done";
  tokenPlain: string;
  expiresAt: Instant;
  bytesWritten: number;
};

type ProcessOutcome = DoneExport | { kind: "failed"; error: ExportJobError } | { kind: "skipped" }; // another worker won the claim, or the user was erased (no mail)

async function processJob(pass: ExportPass, job: JobRow): Promise<ProcessOutcome> {
  const { db, now } = pass;

  // The forget run fails the jobs it sees; this catches one requested while that run was in flight.
  if (await isExportSubjectErased(db, job.userId)) {
    await failExportJob(db, job, now, EXPORT_JOB_ERROR_USER_ERASED);
    return { kind: "skipped" };
  }

  // Claim with a version check so a concurrent worker causes a conflict.
  // Persist downloadStorageKey during the claim: if the worker crashes after
  // writing the ZIP but before marking the job done, cleanup can find the
  // orphaned object instead of leaving it in storage indefinitely.
  const storageKey = buildExportStorageKey(job);
  const claimResult = await updateExportJob(db, job, {
    status: EXPORT_JOB_STATUS.Running,
    startedAt: now,
    downloadStorageKey: storageKey,
  });
  if (!claimResult.isSuccess) {
    return { kind: "skipped" };
  }
  // The claim performed one update.
  const claimed = { ...job, version: job.version + 1 };

  try {
    return await publishExport(pass, claimed, storageKey);
  } catch (e) {
    return endBrokenExport(pass, claimed, errorMessageOf(e));
  }
}

async function publishExport(
  pass: ExportPass,
  claimed: JobRow,
  storageKey: string,
): Promise<ProcessOutcome> {
  const { db, buildStorageProvider, now } = pass;
  const bundle = await runUserExport({
    db,
    registry: pass.registry,
    userId: claimed.userId,
    now,
    escapeHatchAuditSink: pass.escapeHatchAuditSink,
    escapeHatchAuditLog: pass.escapeHatchAuditLog,
    actor: pass.actor,
  });

  const profile = await pass.profileFor(claimed.requestedFromTenantId);
  const ttl = profile.profile.userRights.exportDownloadTtl;

  // Reads use the provider of each file reference's tenantId; the requesting
  // tenant owns the write path.
  const writeProvider = await buildStorageProvider(claimed.requestedFromTenantId);

  const tracker = countingStream(
    createZipStream(bundleToZipEntries(bundle, now, buildStorageProvider)),
  );

  await writeProvider.writeStream(storageKey, tracker.stream, {
    mimeType: "application/zip",
  });

  // A forget run may have erased the user while the ZIP was written. Delete by the in-memory key:
  // a parallel storage-cleanup pass may already have cleared the key on the job row.
  if (await isExportSubjectErased(db, claimed.userId)) {
    await writeProvider.delete(storageKey);
    await failExportJob(db, claimed, now, EXPORT_JOB_ERROR_USER_ERASED);
    return { kind: "skipped" };
  }

  // Create the token before the done transition: if token creation fails, the
  // job is still running and the catch path marks it failed (monotonic status).
  // A crash between the two calls can orphan a token and a ZIP; the next
  // stale-detection pass fails the job and the cleanup pass removes the ZIP.
  const expiresAt = addDurationSpec(now, ttl);
  const tokenPlain = await issueDownloadToken(db, claimed, now, expiresAt);

  // Persist the same expiresAt used for the token on the job row as well.
  const doneResult = await updateExportJob(db, claimed, {
    status: EXPORT_JOB_STATUS.Done,
    completedAt: now,
    expiresAt,
    bytesWritten: tracker.bytes,
  });
  if (!doneResult.isSuccess) {
    // The done transition failed after claiming. Mark the job failed so the
    // operator can see the error; the token and ZIP remain for later cleanup.
    throw new Error(
      `Job ${claimed.id}: failed to flip status=done after successful Token-Create. ${doneResult.error.code}`,
    );
  }

  return { kind: "done", tokenPlain, expiresAt, bytesWritten: tracker.bytes };
}

async function endBrokenExport(
  pass: ExportPass,
  claimed: JobRow,
  message: string,
): Promise<ProcessOutcome> {
  const { db, now } = pass;
  // A forget run that landed between the second check and the done flip: end the job as erased,
  // send no failure mail and expire a token that was already issued. The orphaned ZIP goes with
  // the cleanup pass of this run (failed job with key).
  if (await isExportSubjectErased(db, claimed.userId).catch(() => false)) {
    await expireExportToken(db, claimed, now);
    await failExportJob(db, claimed, now, EXPORT_JOB_ERROR_USER_ERASED).catch(() => {
      /* swallow: the forget run may have ended the job already */
    });
    return { kind: "skipped" };
  }
  // Failure handling is best-effort. If the failure transition also fails, the
  // job remains running and stale detection will recover it on a later run.
  await failExportJob(db, claimed, now, message).catch(() => {
    /* swallow: the next stale pass fails this job */
  });
  return {
    kind: "failed",
    error: { jobId: claimed.id, userId: claimed.userId, phase: "zip-write", message },
  };
}

// Stores only the hash; the returned plain token reaches the notification in memory.
// A rerun (operator flips a job back to pending) already has a token row: a second create would
// start a fresh aggregate that keeps colliding on the one_per_job index during projection
// rebuilds, so the token is rotated in place (fresh hash, audit fields reset).
async function issueDownloadToken(
  db: DbConnection,
  job: JobRow,
  now: Instant,
  expiresAt: Instant,
): Promise<string> {
  const executor = createSystemUser(job.requestedFromTenantId);
  const tdb = systemTenantDb(db, job.requestedFromTenantId);
  const { plain, hash: tokenHash } = await generateDownloadToken();
  const existingToken = await fetchOne<{ id: string; version: number }>(
    db,
    exportDownloadTokensTable,
    { jobId: job.id },
  );
  const issued = { tokenHash, ownerUserId: job.userId, issuedAt: now, expiresAt, useCount: 0 };
  const result = existingToken
    ? await tokenCrud.update(
        {
          id: existingToken.id,
          version: existingToken.version,
          changes: { ...issued, lastUsedAt: null, lastUsedFromIp: null, lastUsedUserAgent: null },
        },
        executor,
        tdb,
      )
    : // useCount is explicitly 0 so verification can increment it without COALESCE.
      await tokenCrud.create({ jobId: job.id, ...issued }, executor, tdb);
  if (!result.isSuccess) {
    throw new Error(`Job ${job.id}: Token-Creation failed before done-flip. ${result.error.code}`);
  }
  return plain;
}

async function staleDetectionPass(pass: ExportPass): Promise<readonly string[]> {
  const { db, now, profileFor } = pass;

  // Fetch all running jobs instead of applying a coarse one-hour filter:
  // exportStaleTimeoutMinutes is tenant-specific and may be as low as five
  // minutes, so a coarse filter could miss stale jobs.
  const candidates = await selectMany<JobRow & { startedAt: Instant | null }>(db, exportJobsTable, {
    status: EXPORT_JOB_STATUS.Running,
  });

  const failed: string[] = [];
  for (const c of candidates) {
    const profile = await profileFor(c.requestedFromTenantId);
    const cutoffMs =
      now.epochMilliseconds - profile.profile.userRights.exportStaleTimeoutMinutes * 60 * 1000;
    const startedMs = c.startedAt?.epochMilliseconds ?? Number.MAX_SAFE_INTEGER;
    if (startedMs < cutoffMs) {
      if (await failExportJob(db, c, now, "stale: worker crashed mid-run")) failed.push(c.id);
    }
  }
  return failed;
}

// Expires instead of deleting: an eventless read-side delete collides with projection rebuilds.
// Best-effort, since download-by-token answers notFound for an erased user regardless.
async function expireExportToken(db: DbConnection, job: JobRow, now: Instant): Promise<void> {
  try {
    const tokenRow = await fetchOne<{ id: string; version: number }>(
      db,
      exportDownloadTokensTable,
      { jobId: job.id },
    );
    if (!tokenRow) return;
    await tokenCrud.update(
      { id: tokenRow.id, version: tokenRow.version, changes: { expiresAt: now } },
      createSystemUser(job.requestedFromTenantId),
      systemTenantDb(db, job.requestedFromTenantId),
    );
  } catch {
    /* swallow: see above */
  }
}

function buildExportStorageKey(job: JobRow): string {
  return `${tenantExportPrefix(job.requestedFromTenantId)}${job.id}.zip`;
}

/** Streams bundle.json plus one ZIP entry per fileRef; `getProvider` caches one provider per tenant. */
async function* bundleToZipEntries(
  bundle: UserExportBundle,
  mtime: Instant,
  getProvider: (tenantId: TenantId) => Promise<FileStorageProvider>,
): AsyncIterable<ZipEntry> {
  // bundle.json first so readers can parse the metadata before the file entries arrive.
  const bundleJson = JSON.stringify(bundle, null, 2);
  yield {
    path: "bundle.json",
    data: oneShot(new TextEncoder().encode(bundleJson)),
    mtime,
  };

  // File binaries: one ZIP entry per fileRef. `data` is the readStream directly,
  // so the ZIP builder consumes chunks without an upfront memory spike. Even
  // with 50 PDFs at 10MB each, at most about 64KB (default highWaterMark) is
  // held in the heap at once.
  for (const ref of bundle.fileRefs) {
    const provider = await getProvider(ref.tenantId);
    yield {
      path: ref.zipPath,
      data: provider.readStream(ref.storageKey),
      mtime,
    };
  }
}

async function* oneShot(bytes: Uint8Array): AsyncIterable<Uint8Array> {
  yield bytes;
}

/** Counts the bytes streamed through; `tracker.bytes` is final after `for await` and feeds `bytesWritten`. */
function countingStream(source: AsyncIterable<Uint8Array>): {
  stream: AsyncIterable<Uint8Array>;
  readonly bytes: number;
} {
  const tracker = { bytes: 0 };
  const stream: AsyncIterable<Uint8Array> = {
    async *[Symbol.asyncIterator]() {
      for await (const chunk of source) {
        tracker.bytes += chunk.byteLength;
        yield chunk;
      }
    },
  };
  return {
    stream,
    get bytes() {
      return tracker.bytes;
    },
  };
}
