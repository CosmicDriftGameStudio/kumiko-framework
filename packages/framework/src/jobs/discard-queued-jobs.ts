import type { Queue } from "bullmq";
import type { JobRunIn } from "../engine/types/index.ts";
import { forEachLaneQueue, type ObliterateJobQueuesOptions } from "./obliterate-job-queues.ts";

const SETTLE_DEADLINE_MS = 5_000;
const SETTLE_POLL_MS = 25;

export type DiscardQueuedJobsOptions = ObliterateJobQueuesOptions;

// Drops the waiting and delayed jobs of a runner's lane queues but keeps its cron schedulers; the runner
// may keep running. A job that is active during the first pass can still park one in any lane, so the
// second pass starts only after both lanes are quiet.
export async function discardQueuedJobs(options: DiscardQueuedJobsOptions): Promise<void> {
  await forEachLaneQueue(options, async (queue, lane) => {
    await queue.drain(true);
    await waitUntilNoJobIsActive(queue, lane);
  });
  await forEachLaneQueue(options, (queue) => queue.drain(true));
}

async function waitUntilNoJobIsActive(queue: Queue, lane: JobRunIn): Promise<void> {
  const deadline = Date.now() + SETTLE_DEADLINE_MS;
  for (;;) {
    const active = await queue.getActiveCount();
    if (active === 0) return;
    if (Date.now() >= deadline) {
      throw new Error(
        `discardQueuedJobs: lane "${lane}" still runs ${active} job(s) after ${SETTLE_DEADLINE_MS} ms`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
  }
}
