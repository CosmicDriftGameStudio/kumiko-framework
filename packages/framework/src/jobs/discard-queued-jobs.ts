import {
  type LaneQueue,
  type ObliterateJobQueuesOptions,
  withLaneQueues,
} from "./obliterate-job-queues.ts";

const SETTLE_DEADLINE_MS = 5_000;
const SETTLE_POLL_MS = 25;

export type DiscardQueuedJobsOptions = ObliterateJobQueuesOptions;

// Drops the waiting and delayed jobs of a runner's lane queues but keeps its cron schedulers; the runner
// may keep running. An active job can still enqueue into any lane, even after that lane was quiet, so all
// lanes are drained and checked together until a drain that followed a quiet check finds nothing active.
export async function discardQueuedJobs(options: DiscardQueuedJobsOptions): Promise<void> {
  await withLaneQueues(options, async (lanes) => {
    const deadline = Date.now() + SETTLE_DEADLINE_MS;
    for (;;) {
      await drainLanes(lanes);
      let busy = await busyLanes(lanes);
      if (busy.length === 0) {
        await drainLanes(lanes);
        busy = await busyLanes(lanes);
        if (busy.length === 0) return;
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `discardQueuedJobs: ${busy.join(", ")} still running after ${SETTLE_DEADLINE_MS} ms`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
    }
  });
}

async function drainLanes(lanes: readonly LaneQueue[]): Promise<void> {
  await Promise.all(lanes.map(({ queue }) => queue.drain(true)));
}

async function busyLanes(lanes: readonly LaneQueue[]): Promise<readonly string[]> {
  const counts = await Promise.all(
    lanes.map(async ({ queue, lane }) => ({ lane, active: await queue.getActiveCount() })),
  );
  return counts
    .filter(({ active }) => active > 0)
    .map(({ lane, active }) => `lane "${lane}" with ${active} job(s)`);
}
