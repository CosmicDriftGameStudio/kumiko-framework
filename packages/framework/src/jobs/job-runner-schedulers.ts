import { isDeepStrictEqual } from "node:util";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { ErrorCode, type Queue } from "bullmq";
import type { JobRunIn } from "../engine/types/index.ts";
import { createFallbackLogger } from "../logging/index.ts";
import { parseJsonOrThrow } from "../utils/safe-json.ts";

// Queue-name convention: <prefix>-<lane>. The prefix is fixed in prod
// ("kumiko-jobs") — it must match between enqueuers and consumers, and an
// accidental drift would silently drop jobs. Tests override via
// `queueNamePrefix` for per-run isolation (stale jobs from a prior run
// don't leak into a new test because the queue name includes a timestamp).
export const DEFAULT_QUEUE_NAME_PREFIX = "kumiko-jobs";

export function queueNameFor(prefix: string, lane: JobRunIn): string {
  return `${prefix}-${lane}`;
}

// perTenant jobs need a source of truth for "which tenants are active" —
// see defaultGetActiveTenantIds in job-runner-gates.ts. The tenant feature
// (bundled-features package) registers a query under this exact name when
// mounted. framework must not depend on bundled-features (wrong direction —
// bundled-features already depends on framework), so this is a name-only
// coupling: createJobRunner looks the handler up in the registry by string
// instead of importing it.
export const ACTIVE_TENANT_IDS_QUERY_NAME = "tenant:query:active-tenant-ids";

/**
 * BullMQ job ids are `repeat:<schedulerId>:<millis>`. Colons inside the
 * scheduler id push the segment count to ≥5, which BullMQ's legacy heuristic
 * treated as old repeatables — spawning a new scheduler entry every tick and
 * leaking permanent `repeat:*` hashes (taskforcesh/bullmq#3828,
 * publicstatus Redis OOM). Strip `.` and `:` from the job QN.
 */
export function schedulerIdForJobName(jobName: string, wakesSleepingApp = true): string {
  const prefix = wakesSleepingApp ? "scheduler-" : NO_WAKE_SCHEDULER_PREFIX;
  return `${prefix}${jobName.replace(/[.:]/g, "-")}`;
}

// Contract with the infra waker of sleeping shared apps: it skips due jobs under this prefix.
const NO_WAKE_SCHEDULER_PREFIX = "scheduler-nowake-";

// Same colon-in-BullMQ-id hazard as schedulerIdForJobName —
// a QN like "publicstatus:job:uptime-probe" must not leave ":" in the id.
export function bootJobIdForJobName(jobName: string): string {
  return `boot-${jobName.replace(/[.:]/g, "-")}`;
}

const SCHEDULER_PAGE_SIZE = 100;

// Rolling deploys run old and new pods against the same Redis for a while; an
// old runner restarting in that window must not delete the scheduler of a
// cron job the new version just added.
export const ORPHAN_SCHEDULER_GRACE_MS = 60 * 60 * 1000;

function schedulerSeenKey(queue: Queue): string {
  return queue.toKey("kumiko-scheduler-seen");
}

// "Seen" has to mean a live runner holds the scheduler, so runners re-stamp
// their own ids periodically; a single stamp at start() would let a runner
// restarting during a mixed-version window longer than the grace period delete
// a scheduler a healthy newer pod still owns.
export async function markSchedulersSeen(
  queue: Queue,
  schedulerIds: ReadonlySet<string>,
): Promise<void> {
  // skip: no cron scheduler on this lane, nothing to stamp
  if (schedulerIds.size === 0) return;
  const stamp = String(Date.now());
  const entries = Object.fromEntries([...schedulerIds].map((id) => [id, stamp]));
  await (await queue.client).hset(schedulerSeenKey(queue), entries);
}

// Collect first: removing while paging would shift the indices.
export async function listJobSchedulerIds(queue: Queue): Promise<string[]> {
  const existingKeys: string[] = [];
  for (let start = 0; ; start += SCHEDULER_PAGE_SIZE) {
    const page = await queue.getJobSchedulers(start, start + SCHEDULER_PAGE_SIZE - 1);
    existingKeys.push(...page.map((scheduler) => scheduler.key));
    if (page.length < SCHEDULER_PAGE_SIZE) break;
  }
  return existingKeys;
}

const STAMP_LISTED_COMMAND = "kumikoStampListedScheduler";

// A second runner may remove the scheduler (or stamp it) after our listing; a blind write would
// leave a stamp nobody cleans up, or overwrite the newer one.
export async function stampSchedulerIfStillListed(
  queue: Queue,
  schedulerId: string,
  stampedAt: number,
): Promise<void> {
  const client = await queue.client;
  client.defineCommand(STAMP_LISTED_COMMAND, {
    numberOfKeys: 2,
    lua: "if redis.call('ZSCORE', KEYS[1], ARGV[1]) then return redis.call('HSETNX', KEYS[2], ARGV[1], ARGV[2]) end return 0",
  });
  await client.runCommand(STAMP_LISTED_COMMAND, [
    queue.toKey("repeat"),
    schedulerSeenKey(queue),
    schedulerId,
    stampedAt,
  ]);
}

type OrphanSchedulerLog = {
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
};

// A cron job dropped from the app (or an older scheduler-id format) leaves its
// scheduler in Redis, where it keeps firing jobs the worker no longer knows
// ("Unknown job"). Best-effort: a Redis hiccup here must not stop the start or
// the refresh tick.
export async function removeOrphanJobSchedulers(
  queue: Queue,
  expectedSchedulerIds: ReadonlySet<string>,
  supersededSchedulerIds: ReadonlySet<string>,
  lane: JobRunIn,
  log: OrphanSchedulerLog,
  // "stamp": a scheduler without a seen entry may be a newer runner's whose own stamp failed or
  // is still pending; it gets the normal grace period instead of an immediate removal.
  unseen: "remove" | "stamp" = "remove",
): Promise<void> {
  try {
    const existingKeys = await listJobSchedulerIds(queue);
    const client = await queue.client;
    const seenAt = await client.hgetall(schedulerSeenKey(queue));
    const now = Date.now();
    for (const key of existingKeys) {
      if (expectedSchedulerIds.has(key)) continue;
      if (unseen === "stamp" && !(key in seenAt)) {
        await stampSchedulerIfStillListed(queue, key, now);
        continue;
      }
      const isWithinGrace = key in seenAt && now - Number(seenAt[key]) < ORPHAN_SCHEDULER_GRACE_MS;
      if (isWithinGrace && !supersededSchedulerIds.has(key)) continue;
      // false when a concurrent runner removed it first
      const removedHere = await queue.removeJobScheduler(key);
      await client.hdel(schedulerSeenKey(queue), key);
      if (removedHere) log.info("removed orphan job scheduler", { schedulerId: key, lane });
    }
  } catch (err) {
    log.warn("orphan job scheduler cleanup failed", { lane, error: errorMessageOf(err) });
  }
}

export type RecreatedScheduler = {
  readonly schedulerId: string;
  readonly otherFlagSchedulerId: string;
};

// The re-create tick lists, then upserts without a lock. A newer runner (other wake flag) can start
// in between and remove our id as superseded, after which our upsert brings it back beside the
// newer one and the job fires twice per slot. The runner that just created its id therefore checks
// again and yields: if both of us create at the same moment, both yield and the next tick creates
// one id again.
export async function removeRecreatedSchedulersBesideOtherFlag(
  queue: Queue,
  recreated: readonly RecreatedScheduler[],
  lane: JobRunIn,
  log: OrphanSchedulerLog,
): Promise<string[]> {
  // skip: nothing was re-created, no race to resolve
  if (recreated.length === 0) return [];
  const existing = new Set(await listJobSchedulerIds(queue));
  const client = await queue.client;
  const yielded: string[] = [];
  for (const { schedulerId, otherFlagSchedulerId } of recreated) {
    if (!existing.has(otherFlagSchedulerId)) continue;
    await queue.removeJobScheduler(schedulerId);
    await client.hdel(schedulerSeenKey(queue), schedulerId);
    yielded.push(schedulerId);
    log.info("removed re-created job scheduler beside the other wake flag's scheduler", {
      schedulerId,
      otherFlagSchedulerId,
      lane,
    });
  }
  return yielded;
}

// Deterministic per-tenant child job id, derived from the perTenant
// wrapper's own BullMQ job id. A cron tick's wrapper id is
// `repeat:<schedulerId>:<millis>` (stable for that tick, including across
// BullMQ's own retry/stalled-job redelivery of the *same* job); a manual
// dispatch's wrapper id is BullMQ's auto-generated id, equally stable
// across retries of that job. Reusing it means a wrapper that runs twice
// for the same trigger (retry after failure, a Redis drop, an instance
// restarting mid-run) re-derives the *same* child ids, and BullMQ's
// existing-jobId add() no-ops the second batch instead of creating
// duplicates — safe only as long as the child job hash outlives the
// wrapper's retry window, enforced at construction against
// COMPLETED_JOB_RETENTION_AGE_SEC (see the invariant check in
// job-runner-redis.ts). The wrapper id already contains ":", so strip
// separators from both halves before joining instead of interpolating raw.
export function perTenantChildJobId(wrapperJobId: string, tenantId: string): string {
  const sanitize = (value: string) => value.replace(/[.:]/g, "-");
  return `child-${sanitize(wrapperJobId)}-${sanitize(tenantId)}`;
}

const SCHEDULER_RECREATE_LOCK_MS = 30_000;

export function schedulerRecreateLockKey(queue: Queue, jobName: string): string {
  return queue.toKey(`sched-recreate:${jobName}`);
}

// Two runners with different wake flags that re-create the same missing cron scheduler in one tick
// both yield to each other's id in removeRecreatedSchedulersBesideOtherFlag, and the cron is gone.
// Only the lock holder re-creates; the other sees the id on its next tick. The lock is left to
// expire instead of released: a runner that listed before the holder finished would otherwise
// claim it right after and create its own id as well.
// BullMQ's client interface has no SET ... NX, so the claim runs as a one-line script.
const CLAIM_LOCK_COMMAND = "kumikoClaimSchedulerRecreate";

export async function claimSchedulerRecreate(queue: Queue, jobName: string): Promise<boolean> {
  const client = await queue.client;
  client.defineCommand(CLAIM_LOCK_COMMAND, {
    numberOfKeys: 1,
    lua: "return redis.call('SET', KEYS[1], '1', 'PX', ARGV[1], 'NX')",
  });
  const claimed = await client.runCommand(CLAIM_LOCK_COMMAND, [
    schedulerRecreateLockKey(queue, jobName),
    SCHEDULER_RECREATE_LOCK_MS,
  ]);
  return claimed === "OK";
}

const SCHEDULER_COLLISION_RETRY_MS = 1000;

function isSchedulerJobIdCollision(err: unknown): boolean {
  return err instanceof Error && "code" in err && err.code === ErrorCode.SchedulerJobIdCollision;
}

// Concurrent runners (API + worker, replicas) upsert the same scheduler id at boot. A
// collision means the slot job already exists and the scheduler was not stored; retrying
// after a second resolves a slot that is due now. A second collision is harmless only if
// another runner stored the same schedule; otherwise it throws.
export async function upsertJobSchedulerRetryOnCollision(
  queue: Pick<Queue, "upsertJobScheduler" | "getJobScheduler">,
  schedulerId: string,
  repeat: Parameters<Queue["upsertJobScheduler"]>[1],
  template: Parameters<Queue["upsertJobScheduler"]>[2],
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  const upsert = () => queue.upsertJobScheduler(schedulerId, repeat, template);
  try {
    await upsert();
    // skip: stored on the first try
    return;
  } catch (err) {
    if (!isSchedulerJobIdCollision(err)) throw err;
  }
  await wait(SCHEDULER_COLLISION_RETRY_MS);
  try {
    await upsert();
  } catch (retryErr) {
    if (!isSchedulerJobIdCollision(retryErr)) throw retryErr;
    const stored = await queue.getJobScheduler(schedulerId);
    if (stored === undefined || !hasSameSchedule(stored, repeat)) throw retryErr;
    createFallbackLogger("job-runner").warn(
      "scheduler already stored by another runner, keeping it",
      { schedulerId },
    );
  }
}

// An upsert drops a scheduler's overdue run and only plans the next slot, so a run that still waits
// has to be kept; the worker plans the next one when it picks it up. A changed definition is stored
// all the same: kept, it might never be, as a frequent cron of a sleeping app is nearly always overdue.
export async function hasOverdueRunWaiting(
  queue: Pick<Queue, "getJobScheduler" | "getJobState" | "defaultJobOptions">,
  schedulerId: string,
  repeat: Parameters<Queue["upsertJobScheduler"]>[1],
  template: NonNullable<Parameters<Queue["upsertJobScheduler"]>[2]>,
): Promise<boolean> {
  const stored = await queue.getJobScheduler(schedulerId);
  if (!stored?.next || stored.next > Date.now() || !hasSameSchedule(stored, repeat)) return false;
  // BullMQ stores the queue's default options merged into the template's, as JSON.
  const wantedOpts = parseJsonOrThrow<unknown>(
    JSON.stringify({ ...queue.defaultJobOptions, ...template.opts }),
    "job scheduler options",
  );
  if (
    stored.name !== template.name ||
    !isDeepStrictEqual(stored.template?.opts ?? {}, wantedOpts)
  ) {
    return false;
  }
  const state = await queue.getJobState(`repeat:${schedulerId}:${stored.next}`);
  return state === "delayed" || state === "waiting" || state === "prioritized";
}

function hasSameSchedule(
  stored: { readonly pattern?: string; readonly every?: number; readonly tz?: string },
  wanted: Parameters<Queue["upsertJobScheduler"]>[1],
): boolean {
  return (
    stored.pattern === wanted.pattern && stored.every === wanted.every && stored.tz === wanted.tz
  );
}
