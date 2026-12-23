import type { JobDefinition } from "@cosmicdrift/kumiko-types/config";
import type { JobsOptions } from "bullmq";
import type { JobInvocation } from "./job-runner-types.ts";

// Only jobs re-enqueued by the old sequential lock path (before in-place delay) still carry
// _priorAttempts in Redis. Nothing writes it anymore; drop once their queue retention has passed.
export function priorAttemptsOf(data: Record<string, unknown>): number {
  const value = data["_priorAttempts"];
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;
}

export function attemptNumberOf(bullJob: JobInvocation): number {
  return bullJob.attemptsMade + 1 + priorAttemptsOf(bullJob.data);
}

// BullMQ stops retrying once attemptsMade reaches the attempts stored on the job, which can differ
// from today's definition for jobs enqueued before a release changed `retries`. Legacy copies with
// _priorAttempts store only the remaining attempts, so those are compared without the prior ones.
export function isFinalAttempt(
  bullJob: JobInvocation,
  jobDef: Pick<JobDefinition, "retries">,
): boolean {
  if (bullJob.retryable === false) return true;
  const storedAttempts = bullJob.opts?.attempts;
  if (storedAttempts !== undefined) return bullJob.attemptsMade + 1 >= storedAttempts;
  return attemptNumberOf(bullJob) >= (jobDef.retries ?? 0) + 1;
}

// Default base delay when a job opts into backoff without an explicit
// delayMs. Without a `delay`, BullMQ's fixed/exponential strategies compute
// NaN/undefined, which is falsy — the job retries immediately instead of
// waiting.
const DEFAULT_JOB_BACKOFF_DELAY_MS = 1_000;

function resolveBackoff(backoff: NonNullable<JobDefinition["backoff"]>) {
  if (typeof backoff === "string") return { type: backoff, delay: DEFAULT_JOB_BACKOFF_DELAY_MS };
  return { type: backoff.type, delay: backoff.delayMs ?? DEFAULT_JOB_BACKOFF_DELAY_MS };
}

// Shared by every enqueue path (dispatch(), handleEvent(), cron, runOnBoot,
// perTenant wrapper/children) — a job with `retries`
// set must retry the same way regardless of how it got enqueued, or it
// fails for good on the very first error on whichever path skips this.
export function buildRetryBullOpts(
  jobDef: JobDefinition,
): Pick<JobsOptions, "attempts" | "backoff" | "priority"> {
  const opts: Pick<JobsOptions, "attempts" | "backoff" | "priority"> = {};
  if (jobDef.priority !== undefined) opts.priority = jobDef.priority;
  if (jobDef.retries !== undefined) opts.attempts = Math.max(1, jobDef.retries + 1);
  if (jobDef.backoff) opts.backoff = resolveBackoff(jobDef.backoff);
  return opts;
}

// BullMQ sweeps queue-wide: any job finishing with keepJobs set can evict
// OTHER jobs in the same completed/failed zset (moveToFinished lua,
// removeJobsByMaxAge/removeJobsByMaxCount), not just the finishing job, and
// the sweep only runs lazily on a later finish into that set. Per-job
// retention is therefore meaningless on a shared queue — only queue-wide,
// age-only retention (no count) is safe: a count would evict perTenant
// children still inside their wrapper's retry window, and boot jobs. The
// completed age must stay above every perTenant wrapper's own worst-case
// retry window (see maxRetryWindowMs and the invariant check in
// job-runner-redis.ts), because child dedup (perTenantChildJobId) relies
// on the children still existing in Redis when a wrapper retry re-derives
// their ids. The margin here is generous — queue wait time isn't bounded by
// backoff — to cover realistic windows. Audit trail lives in read_job_runs,
// not BullMQ.
export const COMPLETED_JOB_RETENTION_AGE_SEC = 86_400; // 24h

export const FAILED_JOB_RETENTION_AGE_SEC = 604_800; // 7d

// Total wall-clock time BullMQ can hold a perTenant wrapper across all its
// retries, consistent with buildRetryBullOpts's own backoff computation.
export function maxRetryWindowMs(jobDef: JobDefinition): number {
  if (!jobDef.backoff || jobDef.retries === undefined) return 0;
  const { type, delay } = resolveBackoff(jobDef.backoff);
  return type === "exponential" ? delay * (2 ** jobDef.retries - 1) : jobDef.retries * delay;
}
