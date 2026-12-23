// process-event — programmatic write handler called by the webhook handler
// (createSubscriptionWebhookRoute) AFTER the plugin has verified the raw body
// and normalized it into a SubscriptionEvent.
//
// **ES pattern:**
//   1. Idempotency check: loads the subscription stream and scans for an
//      already-seen `metadata.providerEventId`. A provider replay
//      (Stripe retry storm) has the same event ID → duplicate=true,
//      with no second append.
//   2. Admission (handler only, not the shared append): `created` needs a
//      checkout from the server's ledger; every other type needs the tenant's
//      current subscription or a ledgered checkout. Else the event is ignored.
//   3. Type mapping: SubscriptionEvent.type (= normalized by the plugin)
//      → one of the 5 ES event types.
//   4. ctx.events.unsafeAppend — the inline projection materializes the
//      `read_subscriptions` row in the same TX.

import {
  configuredPiiSubjectKms,
  encryptPiiFieldValues,
} from "@cosmicdrift/kumiko-framework/crypto";
import { runInOwnSavepoint } from "@cosmicdrift/kumiko-framework/db";
import {
  defineWriteHandler,
  type HandlerContext,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { subscriptionAggregateId } from "../aggregate-id.ts";
import type { IgnoredEventReason } from "../checkout-ledger.ts";
import { SUBSCRIPTION_PII_FIELDS, subscriptionEntity } from "../entities.ts";
import {
  INVOICE_PAID_EVENT_QN,
  INVOICE_PAYMENT_FAILED_EVENT_QN,
  PROVIDER_ID_MAX_CHARS,
  SUBSCRIPTION_AGGREGATE_TYPE,
  SUBSCRIPTION_CANCELED_EVENT_QN,
  SUBSCRIPTION_CREATED_EVENT_QN,
  SUBSCRIPTION_UPDATED_EVENT_QN,
  type SubscriptionEventHeaders,
  type SubscriptionEventPayload,
  subscriptionItemsSchema,
} from "../events.ts";
import { getSubscriptionForTenant } from "../get-subscription-for-tenant.ts";
import { currentTierShortfalls } from "../plan-fit.ts";
import {
  admitProviderEvent,
  clampProviderEventAt,
  isStaleSubscriptionEvent,
  type SubscriptionStreamEvent,
} from "../provider-event-admission.ts";
import { hasSeenProviderEvent } from "../provider-event-seen.ts";
import type { BillingPlanCatalog } from "../types.ts";
import {
  BILLING_SUBSCRIPTION_LOCK_NAMESPACE,
  SubscriptionEventTypes,
  SubscriptionStatuses,
} from "../web/constants.ts";

// =============================================================================
// Input schema = the normalized SubscriptionEvent (without tenantId, which
// comes from event.user.tenantId — the webhook handler sets the
// programmatic user with the tenantId resolved by the plugin).
// =============================================================================

const eventTypeSchema = z.enum([
  SubscriptionEventTypes.created,
  SubscriptionEventTypes.updated,
  SubscriptionEventTypes.canceled,
  SubscriptionEventTypes.invoicePaid,
  SubscriptionEventTypes.invoicePaymentFailed,
]);

const statusSchema = z.enum([
  SubscriptionStatuses.active,
  SubscriptionStatuses.trialing,
  SubscriptionStatuses.pastDue,
  SubscriptionStatuses.canceled,
  SubscriptionStatuses.incomplete,
]);

export const processEventSchema = z.object({
  providerEventId: z.string().min(1).max(200),
  providerName: z.string().min(1).max(50),
  type: eventTypeSchema,
  providerCustomerId: z.string().min(1).max(PROVIDER_ID_MAX_CHARS),
  providerSubscriptionId: z.string().min(1).max(PROVIDER_ID_MAX_CHARS),
  status: statusSchema,
  tier: z.string().min(1).max(50),
  currentPeriodEndIso: z.string().min(1),
  cancelAtIso: z.string().min(1).nullable().optional(),
  items: subscriptionItemsSchema.optional(),
  providerEventAtIso: z.iso.datetime().optional(),
  providerCheckoutId: z.string().min(1).max(200).optional(),
});
export type ProcessEventPayload = z.infer<typeof processEventSchema>;

// Map normalized SubscriptionEventType → fully-qualified ES event-name.
const NORMALIZED_TO_ES_EVENT: Readonly<Record<string, string>> = {
  [SubscriptionEventTypes.created]: SUBSCRIPTION_CREATED_EVENT_QN,
  [SubscriptionEventTypes.updated]: SUBSCRIPTION_UPDATED_EVENT_QN,
  [SubscriptionEventTypes.canceled]: SUBSCRIPTION_CANCELED_EVENT_QN,
  [SubscriptionEventTypes.invoicePaid]: INVOICE_PAID_EVENT_QN,
  [SubscriptionEventTypes.invoicePaymentFailed]: INVOICE_PAYMENT_FAILED_EVENT_QN,
} satisfies Readonly<Record<string, string>>;

const STATE_EVENT_TYPES: ReadonlySet<string> = new Set([
  SubscriptionEventTypes.created,
  SubscriptionEventTypes.updated,
  SubscriptionEventTypes.canceled,
]);

export function isLateStateEvent(
  storedEvents: readonly {
    readonly payload: unknown;
    readonly metadata: { readonly headers?: Record<string, unknown> };
  }[],
  payload: ProcessEventPayload,
): boolean {
  if (payload.providerEventAtIso === undefined || !STATE_EVENT_TYPES.has(payload.type)) {
    return false;
  }
  const incoming = Temporal.Instant.from(payload.providerEventAtIso);
  return storedEvents.some((stored) => {
    const storedAt = propertyOf(stored.payload, "providerEventAtIso");
    if (stored.metadata.headers?.["providerName"] !== payload.providerName) return false;
    if (typeof storedAt !== "string") return false;
    // A stored value that does not parse can never prove a newer event; skip it instead of
    // failing every later delivery of this tenant's stream.
    try {
      const order = Temporal.Instant.compare(Temporal.Instant.from(storedAt), incoming);
      if (order !== 0) return order > 0;
      // Provider timestamps have second resolution: on a tie a stored cancellation wins over
      // a non-terminal state, so a reordered same-second `updated` cannot revive a canceled one.
      return (
        propertyOf(stored.payload, "status") === SubscriptionStatuses.canceled &&
        payload.status !== SubscriptionStatuses.canceled
      );
    } catch {
      return false;
    }
  });
}

// =============================================================================
// appendSubscriptionEvent — the append-body, shared by processEventHandler
// (webhook path) and sync-subscription.write.ts (backfill path). Both call
// this with the same normalized payload shape; the difference is only in
// who constructs `payload` and what `providerEventId` they use.
// =============================================================================

// Locks per aggregate id, so the payment stream reuses it too.
export async function lockAndLoadSubscriptionStream(
  ctx: HandlerContext,
  aggId: string,
): Promise<readonly SubscriptionStreamEvent[]> {
  await ctx.db.advisoryXactLock(BILLING_SUBSCRIPTION_LOCK_NAMESPACE, aggId);
  return ctx.events.load(aggId);
}

type ProviderIds = Pick<SubscriptionEventPayload, "providerCustomerId" | "providerSubscriptionId">;

// ---------------------------------------------------------------
// Encrypt the two provider-subject PII fields before they touch
//    storage — this is the ONLY write path onto the subscription
//    stream, so encrypting here covers both the event-log payload AND
//    (via projection.ts copying the event fields as-is) the
//    read_subscriptions row with a single call. The subject is the
//    TENANT (tenantOwned) — tenant-destroy's subject-keys stage
//    (eraseSubjectKeys) erases exactly this key, so both copies become
//    genuinely unreadable once that stage runs, not just
//    "encrypted at rest". No adapter configured = engine off (fields
//    stay plaintext) — mirrors how the
//    event-store-executor treats an absent piiKms().
// ---------------------------------------------------------------
async function encryptProviderIds(
  tenantId: string,
  { providerCustomerId, providerSubscriptionId, providerEventId }: ProcessEventPayload,
): Promise<ProviderIds> {
  const piiKms = configuredPiiSubjectKms();
  if (!piiKms) return { providerCustomerId, providerSubscriptionId };
  return encryptPiiFieldValues(
    { tenantId, providerCustomerId, providerSubscriptionId },
    subscriptionEntity,
    SUBSCRIPTION_PII_FIELDS,
    piiKms,
    { requestId: `billing-foundation:process-event:${providerEventId}`, tenantId },
    { tenantId, entityName: SUBSCRIPTION_AGGREGATE_TYPE },
  );
}

function toStoredPayload(
  payload: ProcessEventPayload,
  providerIds: ProviderIds,
  consentId: string | undefined,
): SubscriptionEventPayload {
  return {
    providerName: payload.providerName,
    providerCustomerId: providerIds.providerCustomerId,
    providerSubscriptionId: providerIds.providerSubscriptionId,
    status: payload.status,
    tier: payload.tier,
    currentPeriodEndIso: payload.currentPeriodEndIso,
    ...(payload.cancelAtIso !== undefined && { cancelAtIso: payload.cancelAtIso }),
    ...(payload.items !== undefined && { items: payload.items }),
    ...(consentId !== undefined && { consentId }),
    ...(payload.providerEventAtIso !== undefined && {
      providerEventAtIso: payload.providerEventAtIso,
    }),
  };
}

export async function appendSubscriptionEvent(
  ctx: HandlerContext,
  tenantId: string,
  rawPayload: ProcessEventPayload,
  now: Temporal.Instant = Temporal.Now.instant(),
  consentId?: string,
  lockedStream?: readonly SubscriptionStreamEvent[],
): Promise<{
  readonly duplicate: boolean;
  readonly stale?: true;
  readonly subscriptionAggregateId: string;
}> {
  const aggId = subscriptionAggregateId(tenantId);
  const payload = clampProviderEventAt(rawPayload, now);

  // The lock serialises the read (idempotency + late check) with the append; the append is pinned to
  // the version of the stream that was judged, so an unlocked writer slipping in conflicts instead of
  // landing on top. A caller that already holds the lock passes its stream.

  // ---------------------------------------------------------------
  // 1. Idempotency: load the subscription stream and check whether this
  //    providerEventId was already seen. A provider retry storm (Stripe
  //    resends up to 5x within 4h) hits the same stream and finds the
  //    event id in metadata.
  //    O(N) over the whole stream, checkout-opened, consent and plan-switch
  //    events included; kept until load is measured (docs/reference/decisions.md, 2026-11-17).
  // ---------------------------------------------------------------
  const existingEvents = lockedStream ?? (await lockAndLoadSubscriptionStream(ctx, aggId));
  if (hasSeenProviderEvent(existingEvents, payload)) {
    return { duplicate: true, subscriptionAggregateId: aggId };
  }

  // A state event the provider emitted before the newest one already stored is a
  // late delivery: appending it would roll the row back (a canceled subscription
  // would come back active). Invoice events carry the live state, not a snapshot.
  if (isLateStateEvent(existingEvents, payload)) {
    ctx.obs.log?.warn(
      `[billing-foundation:process-event] dropped late ${payload.type} ${payload.providerEventId}: a newer provider event is already stored`,
    );
    return { duplicate: false, stale: true, subscriptionAggregateId: aggId };
  }

  // ---------------------------------------------------------------
  // 2. Map normalized event-type → ES event-FQN.
  // ---------------------------------------------------------------
  const esEventType = NORMALIZED_TO_ES_EVENT[payload.type];
  if (!esEventType) {
    // Schema validation above should already catch this; defensive against
    // drift between the SubscriptionEventTypes enum and the NORMALIZED map.
    throw new Error(`subscription-foundation: no ES event-type mapping for "${payload.type}"`);
  }

  const providerIds = await encryptProviderIds(tenantId, payload);

  // ---------------------------------------------------------------
  // 3. Append the event onto the subscription stream. The inline projection
  //    materializes the read_subscriptions row in the same TX.
  // ---------------------------------------------------------------
  const headers: SubscriptionEventHeaders = {
    providerEventId: payload.providerEventId,
    providerName: payload.providerName,
  };
  await ctx.events.unsafeAppend({
    aggregateId: aggId,
    aggregateType: SUBSCRIPTION_AGGREGATE_TYPE,
    type: esEventType,
    payload: toStoredPayload(payload, providerIds, consentId),
    headers,
    expectedVersion: existingEvents.at(-1)?.version ?? 0,
  });

  return { duplicate: false, subscriptionAggregateId: aggId };
}

type ProcessEventData =
  | {
      readonly ignored: true;
      readonly reason: IgnoredEventReason;
      readonly retry?: true;
      readonly subscriptionAggregateId: string;
    }
  | {
      readonly duplicate: boolean;
      readonly stale?: true;
      readonly subscriptionAggregateId: string;
    };

// The provider already charged for the new tier, so a tier the stock no longer fits is applied
// anyway; the plans query then lists the overage and the stock-cap guards block further writes.
async function warnIfTierExceedsStock(
  ctx: HandlerContext,
  catalog: Pick<BillingPlanCatalog, "fit" | "plans"> | undefined,
  tenantId: string,
  tier: string,
): Promise<void> {
  if (catalog === undefined) return;
  // The check only feeds a warning: a failing app callback or count must not roll back the applied
  // event, and a failed statement leaves the handler transaction aborted unless it ran in a savepoint.
  let shortfalls: Awaited<ReturnType<typeof currentTierShortfalls>>;
  try {
    shortfalls = await runInOwnSavepoint(ctx.db, (savepointDb) =>
      currentTierShortfalls(
        { registry: ctx.registry, locale: ctx.locale, db: savepointDb },
        catalog,
        tier,
      ),
    );
  } catch (e) {
    // Only the error class: a driver or app message may carry row values.
    const errorClass = e instanceof Error ? e.name : typeof e;
    ctx.obs.log?.warn(
      `[billing-foundation:process-event] tier fit check for tenant ${tenantId} failed (${errorClass}); the event is applied without the overage warning`,
    );
    return;
  }
  if (shortfalls.length === 0) return;
  ctx.obs.log?.warn(
    `[billing-foundation:process-event] tenant ${tenantId} moved to tier "${tier}" above its limits: ${shortfalls
      .map((shortfall) => `${shortfall.used} of ${shortfall.limit} ${shortfall.label}`)
      .join(", ")}`,
  );
}

// =============================================================================
// Handler
// =============================================================================
//
// SystemAdmin-only: this handler is called exclusively by the programmatic
// webhook handler (with an internal SystemUser), never directly by the
// tenant admin.
export function createProcessEventHandler(
  now: () => Temporal.Instant,
  catalog?: Pick<BillingPlanCatalog, "fit" | "plans">,
) {
  return defineWriteHandler({
    name: "process-event",
    agent: { expose: false },
    schema: processEventSchema,
    access: { roles: ["SystemAdmin"] },
    handler: async (event, ctx): Promise<WriteResult<ProcessEventData>> => {
      const payload = event.payload;
      const aggId = subscriptionAggregateId(event.user.tenantId);
      // One locked load serves admission and the append; the stream grows with every opened checkout.
      // The lock comes first so the stream and `current` are both read under it.
      const stream = await lockAndLoadSubscriptionStream(ctx, aggId);
      const current = await getSubscriptionForTenant(ctx, event.user.tenantId);
      const admission = admitProviderEvent(ctx, stream, current, payload, now());
      if (!admission.admitted) {
        ctx.obs.log?.warn(
          `[billing-foundation:process-event] ignored ${payload.type} ${payload.providerEventId} (${admission.reason}): provider ${payload.providerName}`,
        );
        return {
          isSuccess: true as const,
          data: {
            ignored: true as const,
            reason: admission.reason,
            ...(admission.retry === true && { retry: true as const }),
            subscriptionAggregateId: aggId,
          },
        };
      }
      if (isStaleSubscriptionEvent(current, payload, now())) {
        ctx.obs.log?.warn(
          `[billing-foundation:process-event] dropped stale ${payload.type} ${payload.providerEventId}: tenant already tracks another subscription`,
        );
        return {
          isSuccess: true as const,
          data: { duplicate: false, stale: true, subscriptionAggregateId: aggId },
        };
      }
      const result = await appendSubscriptionEvent(
        ctx,
        event.user.tenantId,
        payload,
        now(),
        admission.consentId,
        stream,
      );
      const appendedTierChange =
        !result.duplicate && result.stale !== true && current?.tier !== payload.tier;
      if (appendedTierChange) {
        await warnIfTierExceedsStock(ctx, catalog, event.user.tenantId, payload.tier);
      }
      return { isSuccess: true as const, data: result };
    },
  });
}
