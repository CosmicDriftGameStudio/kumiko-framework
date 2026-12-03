import {
  defineWriteHandler,
  type HandlerContext,
  SYSTEM_ROLE,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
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

export type ReconcileQuantitiesResult =
  | { readonly applied: false; readonly reason: "no_switchable_subscription" | "in_sync" }
  | { readonly applied: true; readonly differences: readonly QuantityDifference[] };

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
// subscription is the "actual" side: the daily job runs sync-subscription first, which refreshes it.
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
        return {
          isSuccess: true as const,
          data: { applied: false, reason: "no_switchable_subscription" },
        };
      }
      const differences = quantityDifferences(await desiredQuantities(ctx), subscription.items);
      if (differences.length === 0) {
        return {
          isSuccess: true as const,
          data: { applied: false, reason: "in_sync" },
        };
      }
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
