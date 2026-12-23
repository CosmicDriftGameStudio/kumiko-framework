import { useLocale, useTranslation } from "@cosmicdrift/kumiko-renderer";
import {
  formatMoney,
  PlanCard,
  type PlanCardActionSlot,
  PlanGrid,
} from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import type { BillingPlansResult, BillingPlanView } from "../types.ts";
import { BillingContactPlan } from "./billing-contact-plan.tsx";
import { BillingPlanActions } from "./constants.ts";
import { localizedParams } from "./localized-params.ts";
import { cheapestPrice, intervalKey, pricesDiffer, tierPrices } from "./plan-price.ts";

type CardContext = {
  readonly result: BillingPlansResult;
  readonly redirecting: boolean;
  readonly onAction: (tier: string, kind: "checkout" | "switch") => Promise<void>;
  readonly onManage: () => Promise<void>;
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

// secondaryAction of the current-tier card: the catalog plan's own card, or the synthetic one.
function manageOrReactivateAction({
  result,
  t,
  onManage,
  redirecting,
}: CardContext): PlanCardActionSlot | undefined {
  if (!canManageSubscription(result)) return undefined;
  return {
    label: t(
      result.subscription?.cancelAt != null
        ? "billing-foundation.plans.reactivate"
        : "billing-foundation.plans.manage",
    ),
    onClick: () => {
      void onManage();
    },
    disabled: redirecting,
  };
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
    ...(result.priceNoteKey !== undefined && { note: t(result.priceNoteKey) }),
    ...(key !== undefined && {
      period: t(key, { count: new Intl.NumberFormat(locale).format(price.intervalCount ?? 1) }),
    }),
  };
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
    secondaryAction: plan.isCurrent ? manageOrReactivateAction(context) : undefined,
  };
}

export function BillingPlanGrid({
  shownPlans,
  ...card
}: Omit<CardContext, "t" | "locale"> & {
  readonly shownPlans: readonly BillingPlanView[];
}): ReactNode {
  const context = { ...card, t: useTranslation(), locale: useLocale().locale() };
  const { result, t, locale } = context;
  const visiblePlans = result.enabled ? shownPlans : shownPlans.filter((plan) => plan.isCurrent);
  // The catalog's plans don't have to cover every tier a tenant can be on (a legacy/free/pilot
  // tier outside `catalog.plans`) — then a synthetic current-tier card (no price, no cta) keeps it
  // visible regardless of enabled/disabled.
  const currentTierInPlans = shownPlans.some((plan) => plan.isCurrent);
  return (
    <PlanGrid testId="billing-plans-grid">
      {!currentTierInPlans && (
        <PlanCard
          title={t(result.currentTier.labelKey)}
          current
          testId="billing-plan-card-current"
          features={result.currentTier.benefits.map((benefit) =>
            t(benefit.labelKey, localizedParams(benefit.params, locale)),
          )}
          secondaryAction={manageOrReactivateAction(context)}
        />
      )}
      {visiblePlans.map((plan) => (
        <PlanCard
          key={plan.tier}
          testId={`billing-plan-card-${plan.tier}`}
          {...planCardProps(plan, context)}
        />
      ))}
      {result.contact !== undefined && <BillingContactPlan contact={result.contact} />}
    </PlanGrid>
  );
}
