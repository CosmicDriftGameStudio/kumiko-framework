import { Queue } from "bullmq";
import type { JobRunIn } from "../engine/types/index.ts";
import { parseRedisOpts } from "./job-runner-helpers.ts";
import { queueNameFor } from "./job-runner-schedulers.ts";

const JOB_RUNNER_LANES = ["api", "worker"] as const satisfies readonly JobRunIn[];
const SETTLE_DEADLINE_MS = 5_000;
const SETTLE_POLL_MS = 25;

export type DiscardQueuedJobsOptions = {
  readonly redisUrl: string;
  readonly queueNamePrefix: string;
  readonly bullmqPrefix?: string | undefined;
};

// Drops waiting and delayed jobs of a running runner's lane queues but keeps its cron schedulers.
// Waits until nothing runs first: a job that is active now would park itself again after the drain.
export async function discardQueuedJobs(options: DiscardQueuedJobsOptions): Promise<void> {
  const connection = parseRedisOpts(options.redisUrl);
  await Promise.all(
    JOB_RUNNER_LANES.map(async (lane) => {
      const queue = new Queue(queueNameFor(options.queueNamePrefix, lane), {
        connection,
        prefix: options.bullmqPrefix ?? "bull",
        skipMetasUpdate: true,
      });
      try {
        await waitUntilNothingRuns(queue, lane);
        await queue.drain(true);
      } finally {
        await queue.close();
      }
    }),
  );
}

async function waitUntilNothingRuns(queue: Queue, lane: JobRunIn): Promise<void> {
  const deadline = Date.now() + SETTLE_DEADLINE_MS;
  for (;;) {
    const counts = await queue.getJobCounts("waiting", "active", "prioritized");
    const { waiting = 0, active = 0, prioritized = 0 } = counts;
    if (waiting + active + prioritized === 0) return;
    if (Date.now() >= deadline) {
      throw new Error(
        `discardQueuedJobs: lane "${lane}" still has jobs after ${SETTLE_DEADLINE_MS} ms (waiting ${waiting}, active ${active}, prioritized ${prioritized})`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
  }
}
