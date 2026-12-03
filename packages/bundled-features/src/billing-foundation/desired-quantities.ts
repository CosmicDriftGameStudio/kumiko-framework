import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import { SUBSCRIPTION_CREATED_EVENT_QN, SUBSCRIPTION_UPDATED_EVENT_QN } from "./events.ts";
import {
  createReconcileQuantitiesHandler,
  QuantityReconcileSources,
} from "./handlers/reconcile-quantities.write.ts";
import type { DesiredQuantities } from "./types.ts";
import { SubscriptionFoundationHandlers } from "./web/constants.ts";

export const RECONCILE_QUANTITIES_RETRY = { retries: 3, backoff: "exponential" } as const;

// Only registered when the app supplies `desiredQuantities`. "sequential" never drops a trigger
// (a "skip" job would lose the ones that arrive while another run holds the lock); every run
// compares against the stored subscription first, so an update that changes nothing is a no-op
// without a provider call.
export function registerDesiredQuantities(
  r: FeatureRegistrar,
  desiredQuantities: DesiredQuantities,
): void {
  r.writeHandler(createReconcileQuantitiesHandler(desiredQuantities));
  r.job({
    name: "set-desired-quantities",
    trigger: { on: [SUBSCRIPTION_CREATED_EVENT_QN, SUBSCRIPTION_UPDATED_EVENT_QN] },
    concurrency: "sequential",
    ...RECONCILE_QUANTITIES_RETRY,
    handler: async (_payload, ctx) => {
      const result = await ctx.dispatch.write(SubscriptionFoundationHandlers.reconcileQuantities, {
        source: QuantityReconcileSources.activation,
      });
      if (!result.isSuccess) {
        throw new Error(
          `billing-foundation:set-desired-quantities: reconcile-quantities write failed: ${JSON.stringify(result.error)}`,
        );
      }
      ctx.obs.log.info(
        `[billing-foundation:set-desired-quantities] ${JSON.stringify(result.data)}`,
      );
    },
  });
}
