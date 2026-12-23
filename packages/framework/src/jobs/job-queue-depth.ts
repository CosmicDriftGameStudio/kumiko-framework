import type { Meter } from "@cosmicdrift/kumiko-types/observability";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Queue } from "bullmq";
import type { JobRunIn } from "../engine/types/index.ts";
import { createFallbackLogger, scrubLogText } from "../logging/index.ts";
import { emitJobQueueDepth } from "../observability/standard-metrics.ts";

const QUEUE_DEPTH_POLL_INTERVAL_MS = 15_000;

const QUEUE_DEPTH_WARN_INTERVAL_MS = 5 * 60_000;

// kumiko_job_queue_depth: only the lane's own consumer polls — the count is
// a global Redis-backed value (BullMQ, not per-process), so one reporter per
// lane is enough. Fires once immediately (metrics exist before the first
// poll tick) then on an interval; the caller stores + clears the handle.
export async function startQueueDepthPolling(
  queue: Queue,
  lane: JobRunIn,
  meter: Meter,
): Promise<ReturnType<typeof setInterval>> {
  let lastWarnAt: number | undefined;
  const pollQueueDepth = async (): Promise<void> => {
    try {
      // BullMQ keeps jobs with a priority in their own set; "waiting" does not count them.
      const counts = await queue.getJobCounts(
        "waiting",
        "prioritized",
        "active",
        "delayed",
        "failed",
        "paused",
      );
      emitJobQueueDepth(meter, lane, counts);
    } catch (err) {
      // Next poll retries; the warn is throttled so a Redis outage logs once per interval, not once per poll.
      const nowMs = Date.now();
      if (lastWarnAt === undefined || nowMs - lastWarnAt >= QUEUE_DEPTH_WARN_INTERVAL_MS) {
        lastWarnAt = nowMs;
        createFallbackLogger("job-runner").warn("queue depth poll failed", {
          lane,
          error: scrubLogText(errorMessageOf(err)),
        });
      }
    }
  };
  await pollQueueDepth();
  return setInterval(() => void pollQueueDepth(), QUEUE_DEPTH_POLL_INTERVAL_MS);
}
