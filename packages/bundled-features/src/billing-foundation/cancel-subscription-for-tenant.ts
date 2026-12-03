import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { assertBillingEnabled, findProviderPlugin } from "./checkout-core.ts";
import { withProviderCallTimeout } from "./consumer-protection/termination-provider-timeout.ts";
import { getSubscriptionForTenant, subscriptionReaderFor } from "./get-subscription-for-tenant.ts";
import { isTerminalSubscriptionStatus, type SubscriptionCancelTiming } from "./web/constants.ts";

export type CancelSubscriptionForTenantInput = {
  /** The tenant whose subscription ends. A foreign tenant only works in a handler whose feature
   *  calls `r.systemScope()`; elsewhere it throws. That handler's access rule decides who may do it. */
  readonly tenantId: string;
  readonly when: SubscriptionCancelTiming;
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
  const subscription = await getSubscriptionForTenant(
    subscriptionReaderFor(ctx, input.tenantId, "cancelSubscriptionForTenant"),
    input.tenantId,
  );
  if (!subscription) return { cancelled: false, reason: "no_subscription" };
  if (isTerminalSubscriptionStatus(subscription.status)) {
    return { cancelled: false, reason: "already_canceled" };
  }
  const provider = findProviderPlugin(ctx, subscription.providerName);
  if (!provider?.plugin.cancelSubscription) {
    throw new UnprocessableError("cancel_subscription_not_supported", {
      message: `subscription-foundation: provider "${subscription.providerName}" does not implement cancelSubscription`,
    });
  }
  await assertBillingEnabled(ctx, provider.plugin, "cancel-subscription-for-tenant");
  await withProviderCallTimeout(
    provider.plugin.cancelSubscription(ctx, {
      providerSubscriptionId: subscription.providerSubscriptionId,
      when: input.when,
    }),
  );
  return { cancelled: true };
}
