import { useLocale, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { formatMoney, type PlanCardActionSlot } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import type { BillingPlansResult, BillingPlanView } from "../types.ts";
import { BillingContactPlan } from "./billing-contact-plan.tsx";
import { BillingPlanCell } from "./billing-plan-cell.tsx";
import { BillingPlanActions, SubscriptionStatuses } from "./constants.ts";
import { localizedParams } from "./localized-params.ts";
import { cheapestPrice, intervalKey, pricesDiffer, tierPrices } from "./plan-price.ts";

type CardContext = {
  readonly result: BillingPlansResult;
  readonly redirecting: boolean;
  readonly onAction: (tier: string, kind: "checkout" | "switch") => Promise<void>;
  readonly t: ReturnType<typeof useTranslation>;
  readonly locale: string;
};

export function canManageSubscription({ subscription, canPurchase }: BillingPlansResult): boolean {
  return subscription !== null && !subscription.terminal && canPurchase;
}

/** Which action the plan "would" offer if it weren't blocked — mirrors
 *  plan-catalog.ts's own decision tree, since `unavailable` collapses both
 *  "would checkout" and "would switch" into one action and the disabled CTA
 *  still needs the right label. */
function impliedAction(
  plan: BillingPlanView,
  subscription: BillingPlansResult["subscription"],
): "checkout" | "switch" {
  return subscription !== null && !subscription.terminal && plan.tier !== subscription.tier
    ? "switch"
    : "checkout";
}

/** `!canPurchase` hides every CTA outright (see `purchaseNotAllowed`) — distinct
 *  from the `unavailable` action's disabled CTA, which still shows a button
 *  (for example, when a plan's price failed to load), so this check runs
 *  before the general unavailable fallback. */
function planCta(
  plan: BillingPlanView,
  { result, t, onAction, redirecting }: CardContext,
): PlanCardActionSlot | undefined {
  if (plan.action === BillingPlanActions.current) return undefined;
  if (plan.action === BillingPlanActions.paymentPending) return undefined;
  if (!result.canPurchase) return undefined;
  // A canceled subscription has to be taken back before the plan can change.
  if (result.subscription?.cancelAt != null && !result.subscription.terminal) return undefined;

  const kind =
    plan.action === BillingPlanActions.switch ? "switch" : impliedAction(plan, result.subscription);
  const label = t(
    kind === "switch" ? "billing-foundation.plans.switch" : "billing-foundation.plans.choose",
    { plan: t(plan.labelKey) },
  );
  if (plan.action === BillingPlanActions.unavailable) {
    return { label, onClick: () => {}, disabled: true };
  }
  return {
    label,
    onClick: () => {
      void onAction(plan.tier, kind);
    },
    disabled: redirecting,
  };
}

// undefined drops the price row entirely (billing off means "no price to show"), distinct from
// the `null` price-unavailable state resolvePlanPrices returns for a provider lookup failure.
function planPriceProp(plan: BillingPlanView, { result, t, locale }: CardContext) {
  if (!result.enabled && plan.isCurrent) return undefined;
  const { providers } = result;
  const comparable =
    providers !== undefined && providers.length > 1 ? tierPrices(providers, plan.tier) : [];
  const fromPrice = pricesDiffer(comparable) ? cheapestPrice(comparable) : undefined;
  const price = fromPrice ?? plan.price;
  if (price === null) return null;
  const key = intervalKey(price);
  return {
    amount: formatMoney(price.unitAmount, price.currency, { locale }),
    ...(fromPrice !== undefined && { prefix: t("billing-foundation.plans.priceFrom") }),
    ...(key !== undefined && {
      period: t(key, { count: new Intl.NumberFormat(locale).format(price.intervalCount ?? 1) }),
    }),
  };
}

// The free tier has no provider price; it takes the currency of the paid plans.
function freePrice(plans: readonly BillingPlanView[], locale: string) {
  const currency = plans.find((plan) => plan.price !== null)?.price?.currency;
  return currency === undefined ? undefined : { amount: formatMoney(0, currency, { locale }) };
}

function planCardProps(plan: BillingPlanView, context: CardContext) {
  const { t, locale } = context;
  return {
    title: t(plan.labelKey),
    description:
      plan.action === BillingPlanActions.paymentPending
        ? t("billing-foundation.plans.paymentPending")
        : undefined,
    current: plan.isCurrent,
    ...(plan.blockedReasons !== undefined && { blockedReasons: plan.blockedReasons }),
    price: planPriceProp(plan, context),
    features: plan.benefits.map((benefit) =>
      t(benefit.labelKey, localizedParams(benefit.params, locale)),
    ),
    cta: planCta(plan, context),
  };
}

/** The next plan up leads. When the subscription needs attention, its own box leads instead. */
function leadingTier(plans: readonly BillingPlanView[], context: CardContext): string | undefined {
  const { subscription } = context.result;
  if (subscription?.terminal === true || subscription?.status === SubscriptionStatuses.pastDue) {
    return undefined;
  }
  return plans
    .slice(plans.findIndex((plan) => plan.isCurrent) + 1)
    .find(
      (plan) =>
        plan.action !== BillingPlanActions.unavailable &&
        plan.blockedReasons === undefined &&
        planCta(plan, context) !== undefined,
    )?.tier;
}

export function BillingPlanGrid({
  shownPlans,
  ...card
}: Omit<CardContext, "t" | "locale"> & {
  readonly shownPlans: readonly BillingPlanView[];
}): ReactNode {
  const { Card, Text } = usePrimitives();
  const context = { ...card, t: useTranslation(), locale: useLocale().locale() };
  const { result, t, locale } = context;
  const visiblePlans = result.enabled ? shownPlans : shownPlans.filter((plan) => plan.isCurrent);
  // The catalog's plans don't have to cover every tier a tenant can be on (a legacy/free/pilot
  // tier outside `catalog.plans`) — then a synthetic current-tier card (no price, no cta) keeps it
  // visible regardless of enabled/disabled.
  const currentTierInPlans = shownPlans.some((plan) => plan.isCurrent);
  const leading = leadingTier(visiblePlans, context);
  const showsPrice = visiblePlans.some((plan) => planPriceProp(plan, context));
  return (
    <Card
      slots={{
        title: t("billing-foundation.plans.heading"),
        ...(result.priceNoteKey !== undefined &&
          showsPrice && {
            footer: (
              <Text variant="muted" testId="billing-plans-price-note">
                {t(result.priceNoteKey)}
              </Text>
            ),
          }),
      }}
      options={{ headerLayout: "inline", padded: false }}
    >
      <div className="mt-3 flex flex-col divide-y border-t lg:flex-row lg:divide-x lg:divide-y-0">
        {!currentTierInPlans && (
          <BillingPlanCell
            title={t(result.currentTier.labelKey)}
            current
            testId="billing-plan-card-current"
            features={result.currentTier.benefits.map((benefit) =>
              t(benefit.labelKey, localizedParams(benefit.params, locale)),
            )}
            {...(result.onFreeTier === true && { price: freePrice(shownPlans, locale) })}
          />
        )}
        {visiblePlans.map((plan) => (
          <BillingPlanCell
            key={plan.tier}
            testId={`billing-plan-card-${plan.tier}`}
            leading={plan.tier === leading}
            {...planCardProps(plan, context)}
          />
        ))}
        {result.contact !== undefined && <BillingContactPlan contact={result.contact} />}
      </div>
    </Card>
  );
}
