import { Queue } from "bullmq";
import type { JobRunIn } from "../engine/types/index.ts";
import { parseRedisOpts } from "./job-redis-connection.ts";
import { queueNameFor } from "./job-runner-schedulers.ts";

const JOB_RUNNER_LANES = ["api", "worker"] as const satisfies readonly JobRunIn[];

export type ObliterateJobQueuesOptions = {
  readonly redisUrl: string;
  readonly queueNamePrefix: string;
  readonly bullmqPrefix?: string | undefined;
};

export type LaneQueue = { readonly queue: Queue; readonly lane: JobRunIn };

// Holds every lane queue open for as long as `action` runs.
export async function withLaneQueues(
  options: ObliterateJobQueuesOptions,
  action: (lanes: readonly LaneQueue[]) => Promise<void>,
): Promise<void> {
  const connection = parseRedisOpts(options.redisUrl);
  const lanes = JOB_RUNNER_LANES.map((lane) => ({
    lane,
    // skipMetasUpdate: a fresh Queue otherwise writes its meta key again after obliterate removed it.
    queue: new Queue(queueNameFor(options.queueNamePrefix, lane), {
      connection,
      prefix: options.bullmqPrefix ?? "bull",
      skipMetasUpdate: true,
    }),
  }));
  try {
    await action(lanes);
  } finally {
    await Promise.all(lanes.map(({ queue }) => queue.close()));
  }
}

// Deletes the lane queues of a disposable runner by name, so the cost is the queues' own size
// instead of a SCAN over the whole Redis. The runner must be stopped first.
export async function obliterateJobQueues(options: ObliterateJobQueuesOptions): Promise<void> {
  await withLaneQueues(options, async (lanes) => {
    await Promise.all(lanes.map(({ queue }) => queue.obliterate({ force: true })));
  });
}
