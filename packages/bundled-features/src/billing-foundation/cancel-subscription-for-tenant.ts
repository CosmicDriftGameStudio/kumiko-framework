/// <reference types="temporal-polyfill/global" preserve="true" />

import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { assertBillingEnabled, findProviderPlugin } from "./checkout-core.ts";
import {
  TERMINATION_PROVIDER_LOCK_KEY,
  TERMINATION_PROVIDER_LOCK_NAMESPACE,
} from "./consumer-protection/termination-provider-lock.ts";
import { withProviderCallTimeout } from "./consumer-protection/termination-provider-timeout.ts";
import { getSubscriptionForTenant, subscriptionReaderFor } from "./get-subscription-for-tenant.ts";
import { isSubscriptionBlockingCheckout, type SubscriptionCancelTiming } from "./web/constants.ts";

export type CancelSubscriptionForTenantInput = {
  /** The tenant whose subscription ends. A foreign tenant only works in a handler whose feature
   *  calls `r.systemScope()`; elsewhere it throws. That handler's access rule decides who may do it. */
  readonly tenantId: string;
  readonly when: SubscriptionCancelTiming;
  /** Clock for the stale-`incomplete` cutoff; defaults to the current time. */
  readonly now?: Temporal.Instant;
};

export type CancelSubscriptionForTenantResult =
  | { readonly cancelled: true }
  | { readonly cancelled: false; readonly reason: "no_subscription" | "already_canceled" };

/** Ends the tenant's subscription at its provider, for a platform app that moves the account to
 *  a plan without provider billing. Unlike the consumer-protection termination handlers it
 *  records no termination request and sends no confirmation. The projection follows through the
 *  provider's webhook (or the drift sync), so nothing is written locally. */
export async function cancelSubscriptionForTenant(
  ctx: HandlerContext,
  input: CancelSubscriptionForTenantInput,
): Promise<CancelSubscriptionForTenantResult> {
  const reader = subscriptionReaderFor(ctx, input.tenantId, "cancelSubscriptionForTenant");
  // Same lock as the termination flow, keyed verbatim because the reader's db may belong to another tenant than input.tenantId;
  // pg advisory xact locks are reentrant within one transaction, so a caller already holding it does not deadlock.
  await reader.db.advisoryXactLockByKey(
    TERMINATION_PROVIDER_LOCK_NAMESPACE,
    `${input.tenantId}:${TERMINATION_PROVIDER_LOCK_KEY}`,
  );
  const subscription = await getSubscriptionForTenant(reader, input.tenantId);
  if (!subscription) return { cancelled: false, reason: "no_subscription" };
  // A stale `incomplete` row is already expired at the provider, like a canceled one.
  if (!isSubscriptionBlockingCheckout(subscription, input.now ?? Temporal.Now.instant())) {
    return { cancelled: false, reason: "already_canceled" };
  }
  const provider = findProviderPlugin(ctx, subscription.providerName);
  if (!provider?.plugin.cancelSubscription) {
    throw new UnprocessableError("cancel_subscription_not_supported", {
      message: `subscription-foundation: provider "${subscription.providerName}" does not implement cancelSubscription`,
    });
  }
  await assertBillingEnabled(ctx, provider.plugin, "cancel-subscription-for-tenant");
  try {
    await withProviderCallTimeout(
      provider.plugin.cancelSubscription(ctx, {
        providerSubscriptionId: subscription.providerSubscriptionId,
        when: input.when,
      }),
    );
  } catch (error) {
    ctx.obs.log.warn(
      `[billing-foundation:cancel-subscription-for-tenant] provider cancel failed for tenant ${input.tenantId}: ${error instanceof Error ? error.message : String(error)}`,
    );
    throw new UnprocessableError("provider_cancel_failed", {
      message: `subscription-foundation: provider "${subscription.providerName}" could not cancel the subscription`,
    });
  }
  return { cancelled: true };
}
