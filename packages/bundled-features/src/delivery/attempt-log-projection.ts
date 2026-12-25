import { fetchOne, updateMany, upsertByPk } from "@cosmicdrift/kumiko-framework/db";
import type { DeliveryErrorCode, FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import { projectedAttemptAddress } from "./attempt-log.ts";
import {
  DELIVERY_ATTEMPT_ADDRESS_ERASED_EVENT,
  DELIVERY_ATTEMPT_EVENT,
  DELIVERY_ATTEMPT_FEEDBACK_EVENT,
} from "./constants.ts";
import {
  type DeliveryAttemptPayload,
  deliveryAttemptFeedbackSchema,
  type FeedbackOutcome,
} from "./events.ts";
import { deliveryAttemptsTable } from "./tables.ts";
import { FEEDBACK_FAILURE, isProviderFeedbackFailure } from "./web/feedback-failure.ts";

export { isProviderFeedbackFailure };

export type StoredAttemptState = {
  readonly error: string | null;
  readonly confirmed: boolean | null;
};

const KEEPS_STORED_ADDRESS: ReadonlySet<string> = new Set([
  "held",
  "quiet_hours",
  "collected",
  "collected_into",
] satisfies DeliveryErrorCode[]);

// A provider report can land before the job logs "sent"; "sent" must not lift that verdict.
// A plain "failed" (send_failed) followed by a retry that sends is not a report and still applies.
function keepsStoredFeedback(
  p: DeliveryAttemptPayload,
  storedError: string | null | undefined,
): boolean {
  return p.status === "sent" && isProviderFeedbackFailure(storedError);
}

// Only the first event of a substitute's copy names them; a later one must not wipe them.
function onBehalfColumns(p: DeliveryAttemptPayload) {
  return p.onBehalfOfUserId === undefined
    ? {}
    : {
        onBehalfOfUserId: p.onBehalfOfUserId,
        onBehalfAbsenceIds: p.onBehalfAbsenceIds ?? null,
      };
}

// The target is stamped on the first event only; a later one must not wipe it.
function targetColumns(p: DeliveryAttemptPayload) {
  return p.targetScreenId === undefined
    ? {}
    : { targetScreenId: p.targetScreenId, targetEntityId: p.targetEntityId ?? null };
}

// An async attempt accrues several events on one stream (queued, then sent or failed): the first
// inserts the row, later ones update it, in version order, so replays stay idempotent.
// stored is what the row already carries, undefined while there is no row yet.
export function attemptRowWrite(
  connectionNameChannels: ReadonlySet<string>,
  p: DeliveryAttemptPayload,
  stored?: StoredAttemptState,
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
      collectedIntoAttemptId: p.collectedIntoAttemptId ?? null,
      ...onBehalfColumns(p),
      ...targetColumns(p),
    },
    update: {
      ...(!keepsStoredFeedback(p, stored?.error) && outcome),
      // A provider report can land before the job logs "sent"; it must not be wiped.
      ...(p.confirmed !== undefined && stored?.confirmed !== true && { confirmed: p.confirmed }),
      // These markers carry no address; they must not wipe the one the queued event set.
      ...(!KEEPS_STORED_ADDRESS.has(p.error ?? "") && { recipientAddress }),
      // A later event of the same attempt never overwrites the hash with null.
      ...(p.addressHash !== undefined && { addressHash: p.addressHash }),
      ...(p.collectedIntoAttemptId !== undefined && {
        collectedIntoAttemptId: p.collectedIntoAttemptId,
      }),
      ...onBehalfColumns(p),
      ...targetColumns(p),
    },
  };
}

// A later "delivered" never lifts an earlier bounce; a bounce after "delivered" applies.
export function feedbackRowChange(outcome: FeedbackOutcome) {
  return outcome === "delivered"
    ? { confirmed: true }
    : { status: "failed" as const, error: FEEDBACK_FAILURE[outcome] };
}

/** Returns the set of channels that address a connection by name; the channel extension fills it. */
export function registerDeliveryLogProjection(r: FeatureRegistrar): Set<string> {
  // Inline projection that materialises every delivery attempt into
  // deliveryAttemptsTable. Runs in the SAME transaction as the low-level
  // append(), so callers see their write immediately — no dispatcher
  // drain needed in tests. Chosen over a MultiStreamProjection because
  // delivery-log is a hot read-path for admin/audit UIs that expect
  // read-your-own-write semantics.
  const connectionNameChannels = new Set<string>();
  r.projection({
    name: "delivery-log",
    source: "deliveryAttempt",
    table: deliveryAttemptsTable,
    apply: {
      [DELIVERY_ATTEMPT_EVENT]: async (event, tx) => {
        const payload = event.payload as DeliveryAttemptPayload; // @cast-boundary engine-payload
        const stored = await fetchOne<StoredAttemptState>(tx, deliveryAttemptsTable, {
          id: event.aggregateId,
        });
        const { insert, update } = attemptRowWrite(connectionNameChannels, payload, stored);
        await upsertByPk(
          tx,
          deliveryAttemptsTable,
          {
            ...insert,
            id: event.aggregateId,
            tenantId: event.tenantId,
            createdAt: event.createdAt,
          },
          update,
        );
      },
      [DELIVERY_ATTEMPT_FEEDBACK_EVENT]: async (event, tx) => {
        const { outcome } = deliveryAttemptFeedbackSchema.parse(event.payload);
        await updateMany(tx, deliveryAttemptsTable, feedbackRowChange(outcome), {
          id: event.aggregateId,
        });
      },
      [DELIVERY_ATTEMPT_ADDRESS_ERASED_EVENT]: async (event, tx) => {
        await updateMany(
          tx,
          deliveryAttemptsTable,
          { recipientAddress: null },
          { id: event.aggregateId },
        );
      },
    },
  });
  return connectionNameChannels;
}
