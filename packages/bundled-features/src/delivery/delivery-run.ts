import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import type {
  NotificationTemplateContext,
  NotifyDelivery,
  NotifyJobDispatcher,
  NotifyPriority,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { FileContext } from "@cosmicdrift/kumiko-framework/files";
import type { SubstituteCopy } from "./absence-substitutes.ts";
import type { CollectedOrigin } from "./collected-origin.ts";
import type { catalogEntryOf } from "./notification-catalog.ts";
import type { NotificationTargetRef } from "./notification-link.ts";
import type { ChannelContext, ChannelMessage, DeliveryChannel, DeliveryLogEntry } from "./types.ts";
import type { UnsubscribeLinkRecipient } from "./unsubscribe-link.ts";

// State of one notify() call: collects the per-channel outcome returned to
// the caller. Passed explicitly — the service itself is shared across calls.
export type NotifyRun = {
  readonly tenantId: TenantId;
  readonly notificationType: string;
  readonly priority: NotifyPriority;
  readonly data: Readonly<Record<string, unknown>> | undefined;
  readonly catalogEntry: ReturnType<typeof catalogEntryOf>;
  readonly isSecurity: boolean;
  // One value for all recipients: a withdrawal during the fan-out must reach those not served yet.
  readonly notifiedAtEpochMs: number;
  // All DB work of the call runs here: inside a write transaction the caller passes the
  // outside-tx pool, because the app pool's slots may all be held by waiting write txs.
  readonly db: DbConnection;
  readonly deliveries: NotifyDelivery[];
  readonly jobDispatcher: NotifyJobDispatcher | undefined;
  readonly locale: string | undefined;
  readonly channelNames: ReadonlySet<string> | undefined;
  // Set only when exactly one channel carries the call: the queued job may then free
  // the key on terminal failure without risking a duplicate send on another channel.
  readonly jobIdempotencyKey: string | undefined;
  // The caller's key as given, stamped on every attempt the call logs.
  readonly idempotencyKey: string | undefined;
  readonly callId: string;
  readonly subjectKey: string | undefined;
  readonly filesForTenant: ((tenantId: string) => FileContext | undefined) | undefined;
  // One kill-switch lookup per tenant and channel per notify() call.
  readonly killSwitchVerdicts: Map<string, Promise<boolean>>;
  // One language lookup per tenant and recipient per notify() call, shared by all channels.
  readonly templateContexts: Map<string, Promise<NotificationTemplateContext>>;
  // Set on the derived run of a substitute's copy; every attempt of that copy names the absent person.
  readonly onBehalf?: SubstituteCopy;
  // The page the call is about; stamped on the first event of every attempt.
  readonly target?: NotificationTargetRef;
};

export function recordDelivery(
  run: NotifyRun,
  entry: DeliveryLogEntry,
  deliveryAttemptId?: string,
): void {
  run.deliveries.push({
    channel: entry.channel,
    recipientId: entry.recipientId,
    status: entry.status,
    error: entry.error,
    ...(entry.confirmed === false && { confirmed: entry.confirmed }),
    ...(deliveryAttemptId !== undefined && { deliveryAttemptId }),
  });
}

// Single-shot terminal log (inline channels, skips, idempotency dups). Async
// attempts instead append a queued event up front and a terminal event from
// the send job — see deliverViaChannel + jobs.ts.
export function withIdempotencyKey(
  run: Pick<NotifyRun, "idempotencyKey" | "onBehalf" | "target">,
  entry: DeliveryLogEntry,
): DeliveryLogEntry {
  return {
    ...entry,
    ...(run.idempotencyKey !== undefined && { idempotencyKey: run.idempotencyKey }),
    ...(run.onBehalf !== undefined && {
      onBehalfOfUserId: run.onBehalf.onBehalfOfUserId,
      onBehalfAbsenceIds: run.onBehalf.absenceIds.join(","),
    }),
    ...(run.target !== undefined && {
      targetScreenId: run.target.screenId,
      ...(run.target.entityId !== undefined && { targetEntityId: run.target.entityId }),
    }),
  };
}

// One channel and address of a run, before the message is built.
export type Attempt = {
  readonly channel: DeliveryChannel;
  readonly channelCtx: ChannelContext;
  readonly address: string;
  readonly recipientId: string | null;
  readonly recipient: UnsubscribeLinkRecipient;
};

export type DeliverArgs = Attempt & {
  readonly message: ChannelMessage;
  readonly origin?: CollectedOrigin;
};
