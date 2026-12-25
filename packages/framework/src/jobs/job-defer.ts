import type { JobDeferral } from "@cosmicdrift/kumiko-types/handlers";
import type { JobInvocation } from "./job-runner-types.ts";

type DeferrableInvocation = JobInvocation & {
  readonly moveToDelayed: NonNullable<JobInvocation["moveToDelayed"]>;
};

// Only a run picked up from the queue can be moved to delayed; an inline boot-gate run has neither token nor moveToDelayed.
export function isQueuedRun(
  bullJob: JobInvocation,
  token: string | undefined,
): bullJob is DeferrableInvocation {
  return token !== undefined && bullJob.moveToDelayed !== undefined;
}

export const DEFER_COUNT_KEY = "_deferCount";

// Separate from the maxPerTenant counter so tenant-limit deferrals do not eat into maxDefers.
export const HANDLER_DEFER_COUNT_KEY = "_handlerDeferCount";

export const UNKNOWN_JOB_DEFER_COUNT_KEY = "_unknownJobDefers";

// With the growing delay below about ten minutes, longer than a rolling deploy keeps old pods.
export const UNKNOWN_JOB_MAX_DEFERS = 24;

export const DEFAULT_MAX_DEFERS = 100;

export const DEFER_DELAY_CAP_MS = 30_000;

export const DEFER_BACKOFF_MAX_DOUBLINGS = 5;

export function isJobDeferral(value: unknown): value is JobDeferral {
  return (
    typeof value === "object" && value !== null && "kind" in value && value.kind === "job-deferral"
  );
}

export function priorDeferCountOf(data: Record<string, unknown>, key: string): number {
  const prior = data[key];
  return typeof prior === "number" ? prior : 0;
}

export function hasDeferBudgetLeft(
  data: Record<string, unknown>,
  maxDefers: number | undefined,
): boolean {
  return priorDeferCountOf(data, HANDLER_DEFER_COUNT_KEY) < (maxDefers ?? DEFAULT_MAX_DEFERS);
}

// Growing delay bounds Redis and worker load while one tenant has a large
// backlog: every deferred job would otherwise be re-checked every deferMs.
export function deferDelayMs(deferMs: number, deferCount: number): number {
  const grown = Math.min(
    deferMs * 2 ** Math.min(deferCount, DEFER_BACKOFF_MAX_DOUBLINGS),
    DEFER_DELAY_CAP_MS,
  );
  return grown + Math.floor(Math.random() * deferMs);
}

// BullMQ's moveToActive pushes every activated job onto the head of the active list
// atomically and getJobs(["active"]) reads it head first, so the entries after self are
// exactly the jobs activated before it. processedOn cannot order activations: worker
// clocks tie within a millisecond and drift apart between processes.
// Without self in the list (another lane's queue) there is no shared order: all count.
export function jobsActivatedBefore<T extends { readonly id?: string | undefined }>(
  activeNewestFirst: readonly T[],
  selfJobId: string | undefined,
): readonly T[] {
  const selfIndex =
    selfJobId === undefined ? -1 : activeNewestFirst.findIndex((job) => job.id === selfJobId);
  return selfIndex === -1 ? activeNewestFirst : activeNewestFirst.slice(selfIndex + 1);
}
