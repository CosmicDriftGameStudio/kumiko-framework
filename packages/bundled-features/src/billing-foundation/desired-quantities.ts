import type { FeatureRegistrar, JobContext } from "@cosmicdrift/kumiko-framework/engine";
import {
  SUBSCRIPTION_CREATED_EVENT_QN,
  SUBSCRIPTION_STATE_EVENT_QNS,
  SUBSCRIPTION_UPDATED_EVENT_QN,
} from "./events.ts";
import {
  createReconcileQuantitiesHandler,
  QuantityReconcileSources,
} from "./handlers/reconcile-quantities.write.ts";
import type { DesiredQuantities } from "./types.ts";
import { SubscriptionFoundationHandlers, SubscriptionStatuses } from "./web/constants.ts";

export const RECONCILE_QUANTITIES_RETRY = { retries: 3, backoff: "exponential" } as const;

type StoredStateEvent = {
  readonly id: string;
  readonly type: string;
  readonly payload: Record<string, unknown>;
};

function statusOf(event: StoredStateEvent): string | undefined {
  const status = event.payload["status"];
  return typeof status === "string" ? status : undefined;
}

function isRunningStatus(status: string): boolean {
  return status === SubscriptionStatuses.active || status === SubscriptionStatuses.trialing;
}

// The event carries no previous status, so it comes from the state event before it in the
// stream. An update that stays active must not trigger: the app may be changing quantities right
// now, and its own provider call echoes back as exactly such an update. past_due counts as not
// running, so quantities are caught up once a payment problem is resolved.
export function becameSwitchable(
  stream: readonly StoredStateEvent[],
  triggerEventId: string,
): boolean {
  const index = stream.findIndex((event) => event.id === triggerEventId);
  const trigger = stream[index];
  if (!trigger) return false;
  const status = statusOf(trigger);
  if (status === undefined || !isRunningStatus(status)) return false;
  const previous = stream
    .slice(0, index)
    .reverse()
    .find((event) => SUBSCRIPTION_STATE_EVENT_QNS.has(event.type));
  const previousStatus = previous && statusOf(previous);
  return previousStatus === undefined || !isRunningStatus(previousStatus);
}

// Only registered when the app supplies `desiredQuantities`. "sequential" never drops a trigger
// (a "skip" job would lose the ones that arrive while another run holds the lock).
export function registerDesiredQuantities(
  r: FeatureRegistrar,
  desiredQuantities: DesiredQuantities,
): void {
  r.writeHandler(createReconcileQuantitiesHandler(desiredQuantities));
  // Its own job, so its retries never repeat the status sync's provider call.
  r.job({
    name: "reconcile-subscription-quantities",
    trigger: { maintenance: true },
    perTenant: true,
    ...RECONCILE_QUANTITIES_RETRY,
    handler: async (_payload, ctx) => {
      await dispatchReconcile(
        ctx,
        "reconcile-subscription-quantities",
        QuantityReconcileSources.daily,
      );
    },
  });
  r.job({
    name: "set-desired-quantities",
    trigger: { on: [SUBSCRIPTION_CREATED_EVENT_QN, SUBSCRIPTION_UPDATED_EVENT_QN] },
    concurrency: "sequential",
    ...RECONCILE_QUANTITIES_RETRY,
    handler: async (_payload, ctx) => {
      const triggerEvent = ctx.triggerEvent;
      if (!triggerEvent) return;
      if (ctx.triggerName === SUBSCRIPTION_UPDATED_EVENT_QN) {
        const stream = await ctx.events.load(triggerEvent.aggregateId);
        if (!becameSwitchable(stream, triggerEvent.id)) return;
      }
      await dispatchReconcile(ctx, "set-desired-quantities", QuantityReconcileSources.activation);
    },
  });
}

async function dispatchReconcile(
  ctx: JobContext,
  jobName: string,
  source: (typeof QuantityReconcileSources)[keyof typeof QuantityReconcileSources],
): Promise<void> {
  const result = await ctx.dispatch.write(SubscriptionFoundationHandlers.reconcileQuantities, {
    source,
  });
  if (!result.isSuccess) {
    throw new Error(
      `billing-foundation:${jobName}: reconcile-quantities write failed: ${JSON.stringify(result.error)}`,
    );
  }
  ctx.obs.log.info(`[billing-foundation:${jobName}] ${JSON.stringify(result.data)}`);
}
