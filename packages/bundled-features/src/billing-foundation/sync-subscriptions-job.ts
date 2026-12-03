import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import { RECONCILE_QUANTITIES_RETRY } from "./desired-quantities.ts";
import { QuantityReconcileSources } from "./handlers/reconcile-quantities.write.ts";
import type { DesiredQuantities } from "./types.ts";
import { SubscriptionFoundationHandlers } from "./web/constants.ts";

// Daily drift sync in the maintenance window: catches provider-side changes that never
// reached us as a webhook; a found change appends a state event and the
// subscription-tier-sync job takes the tier along. Not on boot, so a deploy does not
// fire one provider call per tenant. Registered unconditionally, same reasoning as the
// sync-subscription write-handler.
// With `desiredQuantities` the job then compares the app's target quantities with the freshly
// synced stored ones. Each tenant is its own perTenant run, so a failure retries on its own
// and never blocks the other tenants.
export function registerSyncSubscriptionsJob(
  r: FeatureRegistrar,
  desiredQuantities?: DesiredQuantities,
): void {
  r.job({
    name: "sync-subscriptions",
    trigger: { maintenance: true },
    perTenant: true,
    ...(desiredQuantities && RECONCILE_QUANTITIES_RETRY),
    handler: async (_payload, ctx) => {
      const result = await ctx.dispatch.write(SubscriptionFoundationHandlers.syncSubscription, {});
      if (!result.isSuccess) {
        throw new Error(
          `billing-foundation:sync-subscriptions: sync-subscription write failed: ${JSON.stringify(result.error)}`,
        );
      }
      ctx.obs.log.info(`[billing-foundation:sync-subscriptions] ${JSON.stringify(result.data)}`);
      if (!desiredQuantities) return;
      const reconciled = await ctx.dispatch.write(
        SubscriptionFoundationHandlers.reconcileQuantities,
        { source: QuantityReconcileSources.daily },
      );
      if (!reconciled.isSuccess) {
        throw new Error(
          `billing-foundation:sync-subscriptions: reconcile-quantities write failed: ${JSON.stringify(reconciled.error)}`,
        );
      }
      ctx.obs.log.info(
        `[billing-foundation:sync-subscriptions] quantities ${JSON.stringify(reconciled.data)}`,
      );
    },
  });
}
