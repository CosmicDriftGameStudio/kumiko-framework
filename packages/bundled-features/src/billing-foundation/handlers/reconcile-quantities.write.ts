import {
  defineWriteHandler,
  type HandlerContext,
  SYSTEM_ROLE,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import {
  findProviderPlugin,
  findQuantityPriceViolation,
  isBillingEnabled,
} from "../checkout-core.ts";
import { getSubscriptionForTenant } from "../get-subscription-for-tenant.ts";
import { setSubscriptionQuantities } from "../set-subscription-quantities.ts";
import type { DesiredQuantities, SubscriptionLineItem } from "../types.ts";
import { isSwitchableSubscriptionStatus } from "../web/constants.ts";

export const QuantityReconcileSources = {
  activation: "activation",
  daily: "daily",
} as const;

export const reconcileQuantitiesSchema = z
  .object({ source: z.enum([QuantityReconcileSources.activation, QuantityReconcileSources.daily]) })
  .strict();

export type QuantityDifference = {
  readonly priceId: string;
  readonly desired: number;
  readonly actual: number;
};

export type ReconcileSkipReason =
  | "no_switchable_subscription"
  | "provider_unsupported"
  | "billing_disabled"
  | "quantity_price_not_allowed"
  | "invalid_desired_quantities"
  | "in_sync";

export type ReconcileQuantitiesResult =
  | { readonly applied: false; readonly reason: ReconcileSkipReason }
  | { readonly applied: true; readonly differences: readonly QuantityDifference[] };

function skipped(reason: ReconcileSkipReason): WriteResult<ReconcileQuantitiesResult> {
  return { isSuccess: true as const, data: { applied: false, reason } };
}

export function quantityDifferences(
  desired: readonly SubscriptionLineItem[],
  actual: readonly SubscriptionLineItem[],
): readonly QuantityDifference[] {
  const actualByPrice = new Map(actual.map((item) => [item.priceId, item.quantity]));
  return desired.flatMap((item) => {
    const actualQuantity = actualByPrice.get(item.priceId) ?? 0;
    return actualQuantity === item.quantity
      ? []
      : [{ priceId: item.priceId, desired: item.quantity, actual: actualQuantity }];
  });
}

function warnAboutDifferences(
  ctx: HandlerContext,
  tenantId: string,
  differences: readonly QuantityDifference[],
): void {
  for (const difference of differences) {
    ctx.obs.log.warn(
      `[billing-foundation:reconcile-quantities] drift tenant=${tenantId} price=${difference.priceId} desired=${difference.desired} actual=${difference.actual}`,
    );
  }
}

// Provider call outside a transaction (perCommand), like sync-subscription. The stored
// subscription is the "actual" side, refreshed by the daily sync-subscriptions job.
export function createReconcileQuantitiesHandler(desiredQuantities: DesiredQuantities) {
  return defineWriteHandler({
    name: "reconcile-quantities",
    agent: { expose: false },
    // Only the jobs call it; over HTTP every call would be one provider call per request.
    dispatchOnly: true,
    transaction: "perCommand",
    schema: reconcileQuantitiesSchema,
    access: { roles: [SYSTEM_ROLE, "SystemAdmin"] },
    handler: async (event, ctx): Promise<WriteResult<ReconcileQuantitiesResult>> => {
      const tenantId = event.user.tenantId;
      const subscription = await getSubscriptionForTenant(ctx, tenantId);
      if (!subscription || !isSwitchableSubscriptionStatus(subscription.status)) {
        return skipped("no_switchable_subscription");
      }
      // Permanent conditions answer instead of throwing, so a job retry never repeats them.
      const provider = findProviderPlugin(ctx, subscription.providerName);
      if (!provider?.plugin.setQuantities) return skipped("provider_unsupported");
      if (!(await isBillingEnabled(ctx, provider.name))) return skipped("billing_disabled");
      const desired = await desiredQuantities(ctx);
      const violation = findQuantityPriceViolation(provider.plugin, desired, { allowZero: true });
      if (violation) {
        ctx.obs.log.warn(
          `[billing-foundation:reconcile-quantities] tenant=${tenantId} desiredQuantities rejected for provider ${provider.name}: ${violation.code} price=${violation.priceId}`,
        );
        return skipped(
          violation.code === "quantity_price_not_allowed"
            ? "quantity_price_not_allowed"
            : "invalid_desired_quantities",
        );
      }
      const differences = quantityDifferences(desired, subscription.items);
      if (differences.length === 0) return skipped("in_sync");
      if (event.payload.source === QuantityReconcileSources.daily) {
        warnAboutDifferences(ctx, tenantId, differences);
      }
      await setSubscriptionQuantities(ctx, {
        quantities: differences.map(({ priceId, desired }) => ({ priceId, quantity: desired })),
      });
      return {
        isSuccess: true as const,
        data: { applied: true, differences },
      };
    },
  });
}
