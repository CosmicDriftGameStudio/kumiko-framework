import { hasSystemDb, requireSystemDb } from "@cosmicdrift/kumiko-framework/db";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { ConflictError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import {
  assertBillingEnabled,
  assertQuantityPricesAllowed,
  findProviderPlugin,
} from "./checkout-core.ts";
import { getSubscriptionForTenant } from "./get-subscription-for-tenant.ts";
import type { SubscriptionLineItem } from "./types.ts";
import { isSwitchableSubscriptionStatus } from "./web/constants.ts";

export type SetSubscriptionQuantitiesInput = {
  /** Target quantity per quantity price: a missing position is added, a different quantity
   *  changed, 0 removes the position. Positions not named stay as they are. */
  readonly quantities: readonly SubscriptionLineItem[];
  /** Another tenant's subscription to change; default is the caller's own tenant. Only works in a
   *  handler whose feature calls `r.systemScope()`; elsewhere it throws. That handler's access
   *  rule decides who may book for a foreign account. */
  readonly tenantId?: string;
};

function subscriptionReader(ctx: HandlerContext, tenantId: string) {
  if (tenantId === ctx.user.tenantId) {
    return hasSystemDb(ctx) ? { db: ctx.systemDb.scopedTo(ctx.user.tenantId) } : ctx;
  }
  const systemDb = requireSystemDb(ctx, "setSubscriptionQuantities(tenantId)");
  return {
    db: systemDb.acknowledgeCrossTenant(
      `setSubscriptionQuantities reads tenant ${tenantId}'s subscription for the calling system handler`,
    ),
  };
}

/** Sets the target tenant's (default: the caller's) quantity positions at the subscription's
 *  own provider, which prorates the change. The projection follows through the provider's
 *  webhook. Meant to be called from an app write handler that owns the access rules; it finds
 *  the tenant's subscription itself, so the app never handles provider item ids. */
export async function setSubscriptionQuantities(
  ctx: HandlerContext,
  input: SetSubscriptionQuantitiesInput,
): Promise<void> {
  const targetTenantId = input.tenantId ?? ctx.user.tenantId;
  const subscription = await getSubscriptionForTenant(
    subscriptionReader(ctx, targetTenantId),
    targetTenantId,
  );
  if (!subscription || !isSwitchableSubscriptionStatus(subscription.status)) {
    throw new ConflictError({
      i18nKey: "billing-foundation.errors.noActiveSubscription",
      message: "tenant has no active subscription whose quantities can be set",
    });
  }
  const provider = findProviderPlugin(ctx, subscription.providerName);
  if (!provider?.plugin.setQuantities) {
    throw new UnprocessableError("set_quantities_not_supported", {
      message: `subscription-foundation: provider "${subscription.providerName}" does not implement setQuantities`,
    });
  }
  await assertBillingEnabled(ctx, provider.plugin, "set-subscription-quantities");
  assertQuantityPricesAllowed(provider.plugin, provider.name, input.quantities, {
    allowZero: true,
  });
  if (input.quantities.length === 0) return;
  await provider.plugin.setQuantities(ctx, {
    providerSubscriptionId: subscription.providerSubscriptionId,
    quantities: input.quantities,
  });
}
