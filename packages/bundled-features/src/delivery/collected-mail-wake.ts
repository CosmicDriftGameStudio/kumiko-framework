import type { JobContext, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { STANDBY_JOB_ID_PREFIX } from "@cosmicdrift/kumiko-framework/jobs";
import type { JobDeferral } from "@cosmicdrift/kumiko-types/handlers";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { COLLECTION_TICK_MS, nextCollectionTime } from "./collection-times.ts";
import { DeliveryJobs } from "./constants.ts";

const wakePayloadSchema = z.object({ tenantId: z.string().min(1), dueAt: z.number().int() });

// A delayed job is what wakes a sleeping app. One per tenant and time.
export async function wakeForCollectedMail(
  ctx: JobContext,
  tenantId: TenantId,
  hours: readonly number[],
  queuedAt: Temporal.Instant,
): Promise<void> {
  const runner = ctx.services.jobRunner;
  if (runner?.dispatch === undefined) {
    throw new InternalError({ message: "collected mail: job context has no job runner" });
  }
  const collectionTime = nextCollectionTime(queuedAt.toZonedDateTimeISO(ctx.tz.tenant), hours);
  // Mail whose collection time already passed is collected by the next run of the cron job.
  const nextTick =
    (Math.floor(ctx.tz.now().epochMilliseconds / COLLECTION_TICK_MS) + 1) * COLLECTION_TICK_MS;
  const dueAt = Math.max(collectionTime.epochMilliseconds, nextTick);
  await runner.dispatch(
    DeliveryJobs.collectedMailWake,
    { tenantId, dueAt },
    { jobId: `${STANDBY_JOB_ID_PREFIX}collected-mail-wake-${tenantId}-${dueAt}` },
  );
}

// Collects nothing itself: being due is what wakes the app.
export async function collectedMailWakeJob(
  payload: unknown,
  ctx: JobContext,
): Promise<JobDeferral | undefined> {
  const { dueAt } = wakePayloadSchema.parse(payload);
  const now = ctx.tz.now().epochMilliseconds;
  return now < dueAt ? ctx.defer(dueAt - now) : undefined;
}
