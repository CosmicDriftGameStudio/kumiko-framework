import type { MetricsHandle } from "@cosmicdrift/kumiko-framework/observability";
import type { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  type ExportJobCleanupCandidate,
  selectExportJobsForStorageCleanup,
} from "./db/queries/export-jobs.ts";
import { clearExportBundleKey } from "./export-job-updates.ts";
import { selectErasedExportSubjects } from "./lib/export-subject-erased.ts";
import type { ExportPass } from "./run-export-jobs.ts";
import { EXPORT_JOB_STATUS } from "./schema/export-job.ts";

type Instant = InstanceType<ReturnType<typeof getTemporal>["Instant"]>;

// Gauge short name (jobs.ts registers it via r.metric; jobs get no bound ctx.obs.metrics).
// No "_seconds"/"_total" suffix: validateMetricName rejects both on a gauge.
// Unit lives in the r.metric() `unit: "seconds"` declaration instead.
export const EXPORT_CLEANUP_BACKLOG_AGE_METRIC = "export_cleanup_backlog_age";

// Unix seconds of the last storage-cleanup pass that ran to completion. A
// gauge keeps its last value in-process (no TTL), so a dead cron does not make
// the backlog gauge disappear — alert on `time() - this > interval + buffer`.
export const EXPORT_CLEANUP_LAST_RUN_TIMESTAMP_METRIC = "export_cleanup_last_run_timestamp";

export async function storageCleanupPass(pass: ExportPass): Promise<readonly string[]> {
  const { db, now, metrics } = pass;

  // Done jobs are cleaned after expiresAt plus the tenant's grace period
  // (default 24h after expiry, so re-downloads after a dropped connection still
  // work), or at once when their user was erased. Failed jobs with a persisted downloadStorageKey are orphaned ZIPs:
  // the worker wrote the ZIP but failed before the done flip, so no token was
  // ever issued and no user has seen it. They are removed immediately, without
  // grace: the right to erasure outweighs forensics here, and the job's
  // errorMessage and stack trace are the operator's audit record. An operator
  // who needs the ZIP itself must capture it out of band before this pass.
  const candidates = await selectExportJobsForStorageCleanup(
    db,
    EXPORT_JOB_STATUS.Done,
    EXPORT_JOB_STATUS.Failed,
  );

  const cleaned: string[] = [];
  const doneWithKey = candidates.filter(
    (c) => c.status === EXPORT_JOB_STATUS.Done && c.downloadStorageKey,
  );
  const erasedUserIds = await selectErasedExportSubjects(db, [
    ...new Set(doneWithKey.map((c) => c.userId)),
  ]);
  // Candidates past their due-instant, keyed by that instant — used below to
  // report how far cleanup has fallen behind if a candidate is still standing
  // (delete threw, or the version-checked null-out lost a race) once the pass
  // is done. Done jobs are due at expiresAt+grace; Failed jobs (orphaned ZIPs,
  // no TTL) are due at completedAt ?? startedAt, i.e. from the first pass.
  const dueSinceMs = new Map<string, number>();
  let passCompleted = false;
  try {
    for (const c of candidates) {
      if (!c.downloadStorageKey) continue;
      if (!(await isBundleDue(pass, c, erasedUserIds.has(c.userId), dueSinceMs))) continue;
      if (await removeBundle(pass, c, c.downloadStorageKey)) cleaned.push(c.id);
    }
    passCompleted = true;
  } finally {
    setCleanupGauge(
      metrics,
      EXPORT_CLEANUP_BACKLOG_AGE_METRIC,
      oldestOverdueAgeSeconds(dueSinceMs, cleaned, now),
    );
    if (passCompleted) {
      setCleanupGauge(
        metrics,
        EXPORT_CLEANUP_LAST_RUN_TIMESTAMP_METRIC,
        now.epochMilliseconds / 1000,
      );
    }
  }

  return cleaned;
}

// Records in `dueSinceMs` since when the bundle should be gone; false while it has to stay.
async function isBundleDue(
  pass: ExportPass,
  job: ExportJobCleanupCandidate,
  userErased: boolean,
  dueSinceMs: Map<string, number>,
): Promise<boolean> {
  const { now, profileFor } = pass;
  if (job.status !== EXPORT_JOB_STATUS.Done) {
    const failedAt = job.completedAt ?? job.startedAt;
    if (failedAt) dueSinceMs.set(job.id, failedAt.epochMilliseconds);
    return true;
  }
  // An erased user's bundle goes at once, without the expiresAt+grace check.
  if (userErased) {
    dueSinceMs.set(job.id, now.epochMilliseconds);
    return true;
  }
  if (!job.expiresAt) return false;
  // Count the candidate as overdue (lower bound, grace unknown) before the
  // throwing profile lookup, so a failing pass still shows a backlog.
  dueSinceMs.set(job.id, job.expiresAt.epochMilliseconds);
  const profile = await profileFor(job.requestedFromTenantId);
  const cleanupAfter =
    job.expiresAt.epochMilliseconds +
    profile.profile.userRights.exportStorageCleanupGraceHours * 60 * 60 * 1000;
  if (now.epochMilliseconds < cleanupAfter) {
    dueSinceMs.delete(job.id);
    return false;
  }
  dueSinceMs.set(job.id, cleanupAfter);
  return true;
}

async function removeBundle(
  pass: ExportPass,
  job: ExportJobCleanupCandidate,
  downloadStorageKey: string,
): Promise<boolean> {
  try {
    const provider = await pass.buildStorageProvider(job.requestedFromTenantId);
    await provider.delete(downloadStorageKey);
  } catch {
    // best-effort; a failed storage delete retries on the next pass
    return false;
  }
  return clearExportBundleKey(pass.db, {
    id: job.id,
    version: job.version,
    requestedFromTenantId: job.requestedFromTenantId,
    downloadStorageKey,
  });
}

// Seconds since the longest-overdue bundle (Done: expiresAt+grace passed;
// Failed: completedAt ?? startedAt) should have been deleted but still isn't — 0 when the pass
// cleaned everything that was due, or nothing was due.
function oldestOverdueAgeSeconds(
  dueSinceMs: ReadonlyMap<string, number>,
  cleanedIds: readonly string[],
  now: Instant,
): number {
  const cleaned = new Set(cleanedIds);
  return [...dueSinceMs]
    .filter(([id]) => !cleaned.has(id))
    .reduce((oldest, [, dueMs]) => Math.max(oldest, (now.epochMilliseconds - dueMs) / 1000), 0);
}

// Best-effort like the email callbacks: an observability hiccup
// (metric not yet registered on this meter, provider misconfig) must not
// fail a pass that otherwise cleaned up fine.
function setCleanupGauge(metrics: MetricsHandle | undefined, name: string, value: number): void {
  // skip: no meter configured means there is nothing to report.
  if (!metrics) return;
  try {
    metrics.set(name, value);
  } catch (err) {
    // biome-ignore lint/suspicious/noConsole: operator-visibility for observability-emit-failure
    console.warn(
      `[user-data-rights:run-export-jobs] metrics.set(${name}) failed err=${errorMessageOf(err)}`,
    );
  }
}
