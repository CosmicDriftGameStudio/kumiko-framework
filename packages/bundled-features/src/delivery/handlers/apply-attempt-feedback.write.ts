import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { activeBlockSetAt, setAddressBlock } from "../address-block.ts";
import { ATTEMPT_STREAM_LOCK_NAMESPACE } from "../attempt-log.ts";
import {
  DELIVERY_ATTEMPT_AGGREGATE_TYPE,
  DELIVERY_ATTEMPT_FEEDBACK_EVENT,
  EMAIL_CHANNEL_NAME,
} from "../constants.ts";
import { deliveryAttemptFeedbackSchema, FEEDBACK_OUTCOMES } from "../events.ts";
import { deliveryAttemptsTable } from "../tables.ts";

export const attemptFeedbackPayloadSchema = z.object({
  deliveryAttemptId: z.string().uuid(),
  outcome: z.enum(FEEDBACK_OUTCOMES),
  blocksAddress: z.boolean(),
  providerEventId: z.string().min(1).max(200),
});

export const attemptFeedbackResultSchema = z.object({
  outcome: z.enum(["recorded", "duplicate", "unknown_attempt"]),
});
export type AttemptFeedbackResult = z.infer<typeof attemptFeedbackResultSchema>;

// Runs in the attempt's own tenant, so the event lands on the attempt's stream and the block on
// that tenant only.
export const applyAttemptFeedbackWrite = defineWriteHandler<
  "applyAttemptFeedback",
  typeof attemptFeedbackPayloadSchema,
  AttemptFeedbackResult
>({
  name: "applyAttemptFeedback",
  schema: attemptFeedbackPayloadSchema,
  access: { roles: [SYSTEM_ROLE] },
  agent: { expose: false },
  description:
    "Writes a mail provider's report onto a delivery attempt of the tenant it runs in and blocks or unblocks the address; dispatched by recordMailFeedback, not meant for UI callers.",
  systemScope: true,
  handler: async (event, ctx) => {
    const { deliveryAttemptId, outcome, blocksAddress, providerEventId } = event.payload;
    const { tenantId } = event.user;
    const db = ctx.systemDb.scopedTo(tenantId);
    // Held until commit; without it the send job appends on the version this report has read.
    await db.advisoryXactLockByKey(ATTEMPT_STREAM_LOCK_NAMESPACE, deliveryAttemptId);
    const stream = await ctx.events.fetchForWriting({
      aggregateId: deliveryAttemptId,
      aggregateType: DELIVERY_ATTEMPT_AGGREGATE_TYPE,
    });
    const earlier = stream.events
      .filter((stored) => stored.type === DELIVERY_ATTEMPT_FEEDBACK_EVENT)
      .flatMap((stored) => {
        const parsed = deliveryAttemptFeedbackSchema.safeParse(stored.payload);
        return parsed.success ? [parsed.data] : [];
      });
    // A provider repeats reports: the same id or the same result twice is one event, unless the
    // later report is the first to say that the mailbox does not exist.
    const saysNothingNew = earlier.some(
      (f) =>
        f.providerEventId === providerEventId ||
        (f.outcome === outcome && (f.blocksAddress || !blocksAddress)),
    );
    if (saysNothingNew) {
      return { isSuccess: true, data: { outcome: "duplicate" } };
    }
    await stream.appendOne({
      type: DELIVERY_ATTEMPT_FEEDBACK_EVENT,
      payload: { outcome, blocksAddress, providerEventId },
    });

    const row = await fetchOne<{
      addressHash: string | null;
      channel: string;
      createdAt: Temporal.Instant;
    }>(db, deliveryAttemptsTable, {
      id: deliveryAttemptId,
    });
    // Address blocks belong to mail addresses: a report on another channel never sets or lifts one.
    if (row === undefined || row.channel !== EMAIL_CHANNEL_NAME || row.addressHash === null) {
      return { isSuccess: true, data: { outcome: "recorded" } };
    }
    // delivered lifts a block only when this very mail did not bounce first and was created after the
    // block was set: a late report of an older mail says nothing about the address now.
    const blockSetAt =
      outcome === "delivered" ? await activeBlockSetAt(db, tenantId, row.addressHash) : undefined;
    const lifts =
      outcome === "delivered" &&
      earlier.every((f) => f.outcome === "delivered") &&
      blockSetAt !== undefined &&
      Temporal.Instant.compare(row.createdAt, blockSetAt) > 0;
    if ((outcome === "undeliverable" && blocksAddress) || lifts) {
      const result = await setAddressBlock(db, {
        tenantId,
        addressHash: row.addressHash,
        active: !lifts,
        liftedBy: lifts ? event.user.id : null,
      });
      if (!result.isSuccess) return result;
    }
    return { isSuccess: true, data: { outcome: "recorded" } };
  },
});
