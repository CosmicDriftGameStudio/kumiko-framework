// Builds the BillingPlansResult a tenant-admin's billing-plans screen
// renders — resolves live provider prices for every catalog tier, the
// caller's current tier + subscription, and the action available per plan.
// Internal — not re-exported from index.ts.

import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { catalogSubscriptionTerms, isPluginBillingEnabled } from "./checkout-core.ts";
import { getSubscriptionForTenant } from "./get-subscription-for-tenant.ts";
import { blockedReasonsByTier, currentTierShortfalls, overLimitReasonsOf } from "./plan-fit.ts";
import {
  type BillingPlanCatalog,
  type BillingPlansResult,
  type BillingPlanView,
  canSwitchPlans,
  canSwitchPlansInApp,
  type ProviderPrice,
  type SubscriptionProviderPlugin,
} from "./types.ts";
import {
  BillingPlanActions,
  DEFAULT_PURCHASE_ROLES,
  isSubscriptionBlockingCheckout,
  isSwitchableSubscriptionStatus,
  SubscriptionStatuses,
} from "./web/constants.ts";

/** `catalog?.purchaseRoles ?? DEFAULT_PURCHASE_ROLES` — the one place this
 *  fallback is spelled out; plan-catalog.ts and the start-plan-checkout/
 *  switch-plan/create-portal-session handlers all call this instead of
 *  repeating the literal. Accepts `undefined` so create-portal-session
 *  (mounted with or without a catalog) doesn't need its own fallback. */
export function purchaseRolesOf(
  catalog: Pick<BillingPlanCatalog, "purchaseRoles"> | undefined,
): readonly string[] {
  return catalog?.purchaseRoles ?? DEFAULT_PURCHASE_ROLES;
}

export type ResolvedPlanPrice = { readonly priceId: string; readonly price: ProviderPrice } | null;

function unresolvedPrices(catalog: BillingPlanCatalog): Map<string, ResolvedPlanPrice> {
  return new Map(catalog.plans.map((tier) => [tier, null]));
}

function onlyActivePrice(
  ctx: HandlerContext,
  tier: string,
  prices: readonly ProviderPrice[],
): ResolvedPlanPrice {
  const active = prices.filter((p) => p.active === true && p.unitAmount !== null);
  if (active.length > 1) {
    ctx.obs.log?.warn(
      `billing-foundation: tier "${tier}" has ${active.length} active flat-amount prices — expected exactly one, price stays unavailable`,
    );
  }
  const [chosen] = active;
  return active.length === 1 && chosen ? { priceId: chosen.priceId, price: chosen } : null;
}

/** Resolves one active, flat-amount price per plan tier. 0 or >1 active
 *  flat-amount prices for a tier is ambiguous — the caller can't tell which
 *  one the plan means — and resolves to null with a warning instead of an
 *  arbitrary pick. */
export async function resolvePlanPrices(
  ctx: HandlerContext,
  plugin: SubscriptionProviderPlugin,
  catalog: BillingPlanCatalog,
): Promise<ReadonlyMap<string, ResolvedPlanPrice>> {
  if (!plugin.retrievePrices || !plugin.priceToTier) return unresolvedPrices(catalog);

  const entries = Object.entries(plugin.priceToTier);
  const priceIdsOf = (tier: string) =>
    entries.flatMap(([priceId, priceTier]) => (priceTier === tier ? [priceId] : []));
  const allPriceIds = catalog.plans.flatMap(priceIdsOf);
  if (allPriceIds.length === 0) return unresolvedPrices(catalog);

  let prices: readonly ProviderPrice[];
  try {
    prices = await plugin.retrievePrices(ctx, allPriceIds);
  } catch (error) {
    ctx.obs.log?.warn("billing-foundation: retrievePrices threw, all plan prices unavailable", {
      message: errorMessageOf(error),
    });
    return unresolvedPrices(catalog);
  }
  const byPriceId = new Map(prices.map((p) => [p.priceId, p] as const));

  return new Map(
    catalog.plans.map((tier) => {
      const tierPrices = priceIdsOf(tier).flatMap((id) => byPriceId.get(id) ?? []);
      return [tier, onlyActivePrice(ctx, tier, tierPrices)];
    }),
  );
}

type ActiveSubscription = NonNullable<BillingPlansResult["subscription"]>;

/** Whether an existing subscription can move to `tier` via the provider's
 *  plan-switch session — pulled out of resolvePlanAction so that function
 *  stays under the guard's complexity budget. A pending cancellation
 *  (`cancelAt` set) must be reactivated via create-portal-session before a
 *  switch is allowed — same gate `switch-plan.write.ts` enforces server-side. */
function canSwitchToTier(
  tier: string,
  subscription: ActiveSubscription,
  plugin: SubscriptionProviderPlugin | null,
): boolean {
  return (
    isSwitchableSubscriptionStatus(subscription.status) &&
    tier !== subscription.tier &&
    subscription.cancelAt === null &&
    canSwitchPlans(plugin)
  );
}

/** One plan-row's action. paymentPending is checked before the general
 *  unavailable-fallback: the tier a not-yet-
 *  confirmed checkout targets isn't `isCurrent` yet (tier sync only happens
 *  once Stripe confirms payment), so without this branch it would otherwise
 *  show a disabled/checkout CTA instead of the "still completing" hint. */
function resolvePlanAction(
  tier: string,
  price: unknown,
  enabled: boolean,
  { currentTierValue, subscription, canPurchase }: BillingPlansBase,
  plugin: SubscriptionProviderPlugin | null,
): (typeof BillingPlanActions)[keyof typeof BillingPlanActions] {
  if (tier === currentTierValue) return BillingPlanActions.current;

  const isPaymentPendingForTier =
    subscription !== null &&
    !subscription.terminal &&
    subscription.status === SubscriptionStatuses.incomplete &&
    tier === subscription.tier;
  if (isPaymentPendingForTier) return BillingPlanActions.paymentPending;

  if (!enabled || !canPurchase || price === null) return BillingPlanActions.unavailable;

  if (!subscription || subscription.terminal) return BillingPlanActions.checkout;

  return canSwitchToTier(tier, subscription, plugin)
    ? BillingPlanActions.switch
    : BillingPlanActions.unavailable;
}

/** Tenant-level state every provider's plan list is measured against; loaded
 *  once so a multi-provider result does not repeat the reads per provider. */
export type BillingPlansBase = {
  readonly currentTierValue: string;
  readonly subscriptionView: Awaited<ReturnType<typeof getSubscriptionForTenant>>;
  readonly subscription: BillingPlansResult["subscription"];
  readonly blockingSubscription: boolean;
  readonly canPurchase: boolean;
  readonly overLimitReasons: readonly string[];
  readonly firstChargeAtIso?: string;
};

/** A checkout that never activated (stale `incomplete`) is no subscription at all. A canceled one
 *  ended no later than the cancellation was recorded, even if the paid period runs further. */
export function planSubscriptionOf(
  view: Awaited<ReturnType<typeof getSubscriptionForTenant>>,
  blocking: boolean,
): BillingPlansResult["subscription"] {
  if (view === null || (view.status === SubscriptionStatuses.incomplete && !blocking)) return null;
  const scheduledEnd = view.cancelAt ?? view.currentPeriodEnd;
  const cancelAt = blocking
    ? view.cancelAt
    : Temporal.Instant.compare(scheduledEnd, view.lastChangedAt) < 0
      ? scheduledEnd
      : view.lastChangedAt;
  return {
    status: view.status,
    tier: view.tier,
    terminal: !blocking,
    currentPeriodEnd: view.currentPeriodEnd.toString(),
    cancelAt: cancelAt?.toString() ?? null,
  };
}

export async function loadBillingPlansBase(
  ctx: HandlerContext,
  catalog: BillingPlanCatalog,
  now: () => Temporal.Instant,
): Promise<BillingPlansBase> {
  const currentTierValue = await catalog.resolveCurrentTier(ctx.db, ctx.user.tenantId);
  const subscriptionView = await getSubscriptionForTenant(ctx, ctx.user.tenantId);
  const blockingSubscription =
    subscriptionView !== null && isSubscriptionBlockingCheckout(subscriptionView, now());
  const subscription = planSubscriptionOf(subscriptionView, blockingSubscription);
  const canPurchase = purchaseRolesOf(catalog).some((role) => ctx.user.roles.includes(role));
  const overLimitReasons = overLimitReasonsOf(
    ctx,
    await currentTierShortfalls(ctx, catalog, currentTierValue),
  );
  const { trialEndsAtEpochMs } = await catalogSubscriptionTerms(ctx, catalog, now());
  return {
    ...(trialEndsAtEpochMs !== undefined && {
      firstChargeAtIso: Temporal.Instant.fromEpochMilliseconds(trialEndsAtEpochMs).toString(),
    }),
    currentTierValue,
    subscriptionView,
    subscription,
    blockingSubscription,
    canPurchase,
    overLimitReasons,
  };
}

export type ProviderPlanViews = {
  readonly enabled: boolean;
  readonly inAppSwitch: boolean;
  readonly plans: readonly BillingPlanView[];
};

/** `plugin === null` — no provider is registered/resolvable for this
 *  catalog (see checkout-core's `listCatalogProviders`) — collapses onto the
 *  same "enabled: false" result a disabled provider produces, rather than
 *  a separate error shape the panel would need to special-case. */
export async function buildProviderPlanViews(
  ctx: HandlerContext,
  plugin: SubscriptionProviderPlugin | null,
  catalog: BillingPlanCatalog,
  base: BillingPlansBase,
): Promise<ProviderPlanViews> {
  const { currentTierValue } = base;
  const enabled = plugin !== null && (await isPluginBillingEnabled(ctx, plugin));
  const resolvedPrices =
    enabled && plugin ? await resolvePlanPrices(ctx, plugin, catalog) : unresolvedPrices(catalog);

  const blockedByTier = await blockedReasonsByTier(ctx, catalog, currentTierValue);

  const plans: BillingPlanView[] = catalog.plans.map((tier) => {
    const isCurrent = tier === currentTierValue;
    const resolved = resolvedPrices.get(tier) ?? null;
    const price = resolved
      ? {
          unitAmount: resolved.price.unitAmount ?? 0,
          currency: resolved.price.currency,
          interval: resolved.price.interval,
          intervalCount: resolved.price.intervalCount,
        }
      : null;

    const blockedReasons = blockedByTier.get(tier);

    return {
      tier,
      labelKey: catalog.tierLabelKey(tier),
      price,
      benefits: catalog.benefits(tier),
      isCurrent,
      action: resolvePlanAction(tier, price, enabled, base, plugin),
      ...(blockedReasons !== undefined && { blockedReasons }),
    };
  });

  return { enabled, inAppSwitch: plugin !== null && canSwitchPlansInApp(plugin), plans };
}

export function toBillingPlansResult(
  catalog: BillingPlanCatalog,
  base: BillingPlansBase,
  views: ProviderPlanViews,
): BillingPlansResult {
  const { currentTierValue, subscription, canPurchase, overLimitReasons } = base;
  return {
    ...(base.firstChargeAtIso !== undefined && { firstChargeAtIso: base.firstChargeAtIso }),
    enabled: views.enabled,
    currentTier: {
      tier: currentTierValue,
      labelKey: catalog.tierLabelKey(currentTierValue),
      benefits: catalog.benefits(currentTierValue),
      ...(overLimitReasons.length > 0 && { overLimitReasons }),
    },
    subscription,
    canPurchase,
    plans: views.plans,
    ...(views.inAppSwitch && { inAppPlanSwitch: true as const }),
    ...(catalog.contact !== undefined && { contact: catalog.contact }),
    ...(catalog.priceNoteKey !== undefined && { priceNoteKey: catalog.priceNoteKey }),
    ...(currentTierValue === catalog.freeTier && { onFreeTier: true as const }),
    ...(catalog.endedNoteKey !== undefined && { endedNoteKey: catalog.endedNoteKey }),
    ...(catalog.freeTier !== undefined && {
      freeTierLabelKey: catalog.tierLabelKey(catalog.freeTier),
    }),
    ...(catalog.endedEffects !== undefined && {
      endedEffects:
        typeof catalog.endedEffects === "function"
          ? catalog.endedEffects(subscription?.tier ?? currentTierValue)
          : catalog.endedEffects,
    }),
  };
}
