import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { JobRunIn } from "../engine/types/index.ts";
import { isScheduledTrigger, scheduleRepeatOptions } from "./cron-repeat-options.ts";
import { buildRetryBullOpts } from "./job-retry-policy.ts";
import { PER_TENANT_PREFIX } from "./job-runner-gates.ts";
import {
  claimSchedulerRecreate,
  hasOverdueRunWaiting,
  listJobSchedulerIds,
  markSchedulersSeen,
  ORPHAN_SCHEDULER_GRACE_MS,
  type RecreatedScheduler,
  removeOrphanJobSchedulers,
  removeRecreatedSchedulersBesideOtherFlag,
  schedulerIdForJobName,
  upsertJobSchedulerRetryOnCollision,
} from "./job-runner-schedulers.ts";
import { type JobRunnerScope, laneForJob } from "./job-runner-scope.ts";

type CronWiring = {
  readonly scope: JobRunnerScope;
  readonly log: Parameters<typeof removeOrphanJobSchedulers>[4];
};

// With scheduleCronJobs=false nothing is expected, so the sweep treats a scheduler left behind by
// an earlier run as an orphan and no seen stamps land on ids without a scheduler.
function cronJobsForLane(scope: JobRunnerScope, lane: JobRunIn) {
  if (scope.options.scheduleCronJobs === false) return [];
  return [...scope.allJobs].flatMap(([name, jobDef]) => {
    const { trigger } = jobDef;
    if (laneForJob(jobDef) !== lane || !isScheduledTrigger(trigger)) return [];
    const wakesSleepingApp = trigger.wakesSleepingApp !== false;
    const schedulerId = schedulerIdForJobName(name, wakesSleepingApp);
    const otherFlagSchedulerId = schedulerIdForJobName(name, !wakesSleepingApp);
    return [{ name, jobDef, trigger, schedulerId, otherFlagSchedulerId }];
  });
}

// `superseded`: the ids the jobs would have with the other wake flag. No runner of any version
// expects both ids of one job, so a leftover under that id goes without the orphan grace period.
export function cronSchedulerIdsForLane(
  scope: JobRunnerScope,
  lane: JobRunIn,
  superseded = false,
): Set<string> {
  return new Set(
    cronJobsForLane(scope, lane).map((job) =>
      superseded ? job.otherFlagSchedulerId : job.schedulerId,
    ),
  );
}

// With `skipIfPresent` only jobs with neither id in that set are upserted: the other wake flag's id
// belongs to a runner of another version, and ours beside it would fire the job twice. Those jobs
// also need the re-create lock, so a concurrent runner of the other flag cannot create its id in
// the same tick.
export async function upsertCronSchedulers(
  { scope }: CronWiring,
  lane: JobRunIn,
  skipIfPresent?: ReadonlySet<string>,
): Promise<RecreatedScheduler[]> {
  const queue = scope.queues[lane];
  const upserted: RecreatedScheduler[] = [];
  for (const job of cronJobsForLane(scope, lane)) {
    const { name, jobDef, schedulerId, otherFlagSchedulerId } = job;
    if (skipIfPresent?.has(schedulerId) || skipIfPresent?.has(otherFlagSchedulerId)) continue;
    if (skipIfPresent !== undefined && !(await claimSchedulerRecreate(queue, name))) continue;
    const repeat = scheduleRepeatOptions(job.trigger, scope.options.maintenanceWindow);
    const template = {
      name: jobDef.perTenant ? `${PER_TENANT_PREFIX}${name}` : name,
      data: {},
      // Retention comes from the queue's defaultJobOptions.
      opts: { ...buildRetryBullOpts(jobDef) },
    };
    // Only at start: the re-create tick upserts schedulers that are gone.
    if (
      skipIfPresent === undefined &&
      (await hasOverdueRunWaiting(queue, schedulerId, repeat, template))
    ) {
      continue;
    }
    upserted.push({ schedulerId, otherFlagSchedulerId });
    await upsertJobSchedulerRetryOnCollision(queue, schedulerId, repeat, template);
  }
  return upserted;
}

// Another runner may have removed one of ours (its sweep after our stamps failed, a manual
// cleanup). Only the missing ones: an upsert of a live scheduler drops its queued next job.
async function recreateMissingCronSchedulers(
  cron: CronWiring,
  lane: JobRunIn,
  schedulerIds: ReadonlySet<string>,
): Promise<void> {
  // skip: no cron scheduler on this lane to keep alive
  if (schedulerIds.size === 0) return;
  const queue = cron.scope.queues[lane];
  const existing = new Set(await listJobSchedulerIds(queue));
  const recreated = await upsertCronSchedulers(cron, lane, existing);
  const yielded = new Set(
    await removeRecreatedSchedulersBesideOtherFlag(queue, recreated, lane, cron.log),
  );
  const kept = recreated.map((entry) => entry.schedulerId).filter((id) => !yielded.has(id));
  if (kept.length > 0) {
    cron.log.info("re-created missing job schedulers", { schedulerIds: kept, lane });
  }
}

// The orphan sweep repeats here because at start() the previous version's schedulers are still
// within their grace period. It skips the superseded rule: an older pod would delete a newer pod's
// flipped-wake-flag id on every tick of a rolling update.
async function refreshSchedulerSeen(
  cron: CronWiring,
  lane: JobRunIn,
  schedulerIds: ReadonlySet<string>,
): Promise<void> {
  const queue = cron.scope.queues[lane];
  await markSchedulersSeen(queue, schedulerIds);
  // Sweep first: the re-create skips a job whose other-wake-flag id exists,
  // and must not skip for an id this tick removes.
  await removeOrphanJobSchedulers(queue, schedulerIds, new Set(), lane, cron.log, "stamp");
  await recreateMissingCronSchedulers(cron, lane, schedulerIds);
}

// Runs on a lane without own cron jobs too: a deploy that drops a lane's
// last cron job still has to sweep that job's scheduler.
export function startSchedulerSeenRefresh(
  cron: CronWiring,
  lane: JobRunIn,
  schedulerIds: ReadonlySet<string>,
): ReturnType<typeof setInterval> {
  const refreshMs = cron.scope.options.schedulerSeenRefreshMs ?? ORPHAN_SCHEDULER_GRACE_MS / 4;
  const timer = setInterval(() => {
    refreshSchedulerSeen(cron, lane, schedulerIds).catch((err: unknown) => {
      cron.log.warn("scheduler seen refresh failed", { error: errorMessageOf(err) });
    });
  }, refreshMs);
  timer.unref();
  return timer;
}
