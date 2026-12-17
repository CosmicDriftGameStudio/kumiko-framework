import { projectedAttemptAddress } from "./attempt-log.ts";
import type { DeliveryAttemptPayload, FeedbackOutcome } from "./events.ts";

const FEEDBACK_FAILURE = {
  undeliverable: "undeliverable",
  mailbox_full: "mailbox_full",
  spam: "marked_as_spam",
} as const satisfies Record<Exclude<FeedbackOutcome, "delivered">, string>;

// An async attempt accrues several events on one stream (queued, then sent or failed): the first
// inserts the row, later ones update it, in version order, so replays stay idempotent.
export function attemptRowWrite(
  connectionNameChannels: ReadonlySet<string>,
  p: DeliveryAttemptPayload,
) {
  // Events written before write-time masking carry the full address; mask on rebuild.
  const recipientAddress = projectedAttemptAddress(
    connectionNameChannels,
    p.channel,
    p.recipientAddress,
  );
  const outcome = { status: p.status, error: p.error };
  return {
    insert: {
      ...outcome,
      confirmed: p.confirmed ?? null,
      notificationType: p.notificationType,
      channel: p.channel,
      recipientId: p.recipientId,
      recipientAddress,
      priority: p.priority,
      idempotencyKey: p.idempotencyKey ?? null,
      addressHash: p.addressHash ?? null,
    },
    update: {
      ...outcome,
      // A provider report can land before the job logs "sent"; it must not be wiped.
      ...(p.confirmed !== undefined && { confirmed: p.confirmed }),
      // The "held" marker carries no address; it must not wipe the one the queued event set.
      ...(p.error !== "held" && { recipientAddress }),
      // A later event of the same attempt never overwrites the hash with null.
      ...(p.addressHash !== undefined && { addressHash: p.addressHash }),
    },
  };
}

// A later "delivered" never lifts an earlier bounce; a bounce after "delivered" applies.
export function feedbackRowChange(outcome: FeedbackOutcome) {
  return outcome === "delivered"
    ? { confirmed: true }
    : { status: "failed" as const, error: FEEDBACK_FAILURE[outcome] };
}
