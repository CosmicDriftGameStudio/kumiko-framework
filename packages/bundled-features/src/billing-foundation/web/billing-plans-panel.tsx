import {
  type ExtensionSectionProps,
  useLocale,
  useMutation,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { toInstant, type WriteResult } from "@cosmicdrift/kumiko-renderer/headless";
import { formatMoney } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useState } from "react";
import type { BillingPlansResult } from "../types.ts";
import { BillingPlanGrid, canManageSubscription } from "./billing-plan-grid.tsx";
import { BillingSubscriptionBox } from "./billing-subscription-box.tsx";
import { CancelContractDialog } from "./cancel-contract-dialog.tsx";
import { CheckoutConsentDialog, type CheckoutConsentPayload } from "./checkout-consent-dialog.tsx";
import {
  SubscriptionFoundationHandlers,
  SubscriptionFoundationQueries,
  SubscriptionStatuses,
} from "./constants.ts";
import { resolveConsentLocale } from "./consumer-protection/consent-locale.ts";
import { intervalKey, pricesDiffer, renewalKey, tierPrices } from "./plan-price.ts";
import { PlanSwitchConfirmDialog } from "./plan-switch-confirm-dialog.tsx";

type NoticeError = NonNullable<ReturnType<typeof useQuery>["error"]>;

function BillingPlansNotices({
  result,
  mutationError,
  switchRequested,
  showOverLimit,
}: {
  readonly result: BillingPlansResult;
  readonly mutationError: NoticeError | null;
  readonly switchRequested: boolean;
  readonly showOverLimit: boolean;
}): ReactNode {
  const t = useTranslation();
  const { Banner } = usePrimitives();
  return (
    <>
      {switchRequested && (
        <Banner variant="info" testId="billing-plans-panel-switch-requested">
          {t("billing-foundation.plans.planSwitchRequested")}
        </Banner>
      )}
      {mutationError !== null && (
        <Banner variant="error" testId="billing-plans-panel-mutation-error">
          {t(mutationError.i18nKey, mutationError.i18nParams)}
        </Banner>
      )}
      {showOverLimit && result.currentTier.overLimitReasons !== undefined && (
        <Banner variant="warning" testId="billing-plans-panel-over-limit">
          {t("billing-foundation.plans.overLimit")} {result.currentTier.overLimitReasons.join(" ")}
        </Banner>
      )}
    </>
  );
}

// Mutations and dialog state behind every button of the panel.
function usePlanOrdering(data: BillingPlansResult | null | undefined) {
  const checkoutMutation = useMutation<{ readonly url: string }>(
    SubscriptionFoundationHandlers.startPlanCheckout,
  );
  const switchMutation = useMutation<{ readonly url: string }>(
    SubscriptionFoundationHandlers.switchPlan,
  );
  const portalMutation = useMutation<{ readonly url: string }>(
    SubscriptionFoundationHandlers.createPortalSession,
  );

  // Single flag for every CTA + the manage-button: set on click, held through
  // a successful mutation (the tab is about to navigate away), reset only on
  // failure. Scoping "pending" per-button would leave the just-clicked button
  // enabled during its own in-flight request — a double-click risk — and
  // `mutation.pending` alone drops before `window.location.assign` completes.
  const [redirecting, setRedirecting] = useState(false);
  const [consentTier, setConsentTier] = useState<string | null>(null);
  const [chosenProvider, setChosenProvider] = useState<string | null>(null);
  const [switchTier, setSwitchTier] = useState<string | null>(null);

  // Only present when the tenant can choose (several offered providers) or
  // the single offered provider has a note; absent means the server decides.
  const providers = data?.providers;
  const activeProvider = providers?.find((p) => p.name === chosenProvider) ?? providers?.[0];
  const providerArg = activeProvider ? { providerName: activeProvider.name } : {};

  async function redirectAfter(
    mutate: () => Promise<WriteResult<{ readonly url: string }>>,
  ): Promise<void> {
    setRedirecting(true);
    const result = await mutate();
    if (result.isSuccess) {
      window.location.assign(result.data.url);
    } else {
      setRedirecting(false);
    }
  }

  async function orderWithConsent(
    tier: string,
    consent: CheckoutConsentPayload | undefined,
  ): Promise<WriteResult<{ readonly url: string }>> {
    const result = await checkoutMutation.mutate({
      tier,
      ...(consent !== undefined && { consent }),
      ...providerArg,
    });
    if (result.isSuccess) {
      setRedirecting(true);
      window.location.assign(result.data.url);
    }
    return result;
  }

  async function handleAction(tier: string, kind: "checkout" | "switch"): Promise<void> {
    const needsConsentDialog =
      data?.consumerProtection !== undefined || (providers?.length ?? 0) > 1;
    if (kind === "checkout" && needsConsentDialog) {
      setChosenProvider(null);
      setConsentTier(tier);
      return;
    }
    if (kind === "switch" && data?.inAppPlanSwitch) {
      setSwitchTier(tier);
      return;
    }
    await redirectAfter(() =>
      kind === "checkout"
        ? checkoutMutation.mutate({ tier, ...providerArg })
        : switchMutation.mutate({ tier }),
    );
  }

  return {
    redirecting,
    consentTier,
    setConsentTier,
    switchTier,
    setSwitchTier,
    activeProvider,
    setChosenProvider,
    handleAction,
    handleManage: () => redirectAfter(() => portalMutation.mutate({})),
    orderWithConsent,
    // The consent dialog shows the checkout error itself.
    mutationError:
      (consentTier === null ? checkoutMutation.error : null) ??
      switchMutation.error ??
      portalMutation.error,
  };
}

function PlanConsent({
  result,
  ordering,
  onConsentTextOutdated,
}: {
  readonly result: BillingPlansResult;
  readonly ordering: ReturnType<typeof usePlanOrdering>;
  readonly onConsentTextOutdated: () => void;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { providers } = result;
  const { activeProvider } = ordering;
  const dialogPlans = activeProvider?.plans ?? result.plans;
  const plan = dialogPlans.find((candidate) => candidate.tier === ordering.consentTier);
  // skip: no plan is waiting for consent, or it has no price to consent to
  if (plan === undefined || plan.price === null) return null;
  const { tier, price } = plan;
  const count = new Intl.NumberFormat(locale).format(price.intervalCount ?? 1);
  const periodKey = intervalKey(price);
  const noteLocale = resolveConsentLocale(locale);
  const noteOf = (provider: { readonly note?: Readonly<Record<string, string>> }) =>
    provider.note?.[noteLocale] ?? provider.note?.["en"];
  const singleProviderNote =
    providers !== undefined && providers.length === 1 && providers[0] !== undefined
      ? noteOf(providers[0])
      : undefined;

  function providerChoice() {
    if (providers === undefined || providers.length < 2 || activeProvider === undefined) {
      return undefined;
    }
    const showPrices = pricesDiffer(tierPrices(providers, tier));
    return {
      value: activeProvider.name,
      onChange: ordering.setChosenProvider,
      options: providers.map((provider) => {
        const offered = provider.plans.find((candidate) => candidate.tier === tier)?.price;
        const note = noteOf(provider);
        return {
          value: provider.name,
          title: provider.displayName,
          ...(note !== undefined && { description: note }),
          ...(showPrices &&
            offered && {
              aside: formatMoney(offered.unitAmount, offered.currency, { locale }),
            }),
        };
      }),
    };
  }

  return (
    <CheckoutConsentDialog
      open
      onOpenChange={(open) => {
        if (!open) ordering.setConsentTier(null);
      }}
      planName={t(plan.labelKey)}
      price={{
        amount: formatMoney(price.unitAmount, price.currency, { locale }),
        ...(periodKey !== undefined && { period: t(periodKey, { count }) }),
        renewalKey: renewalKey(price),
        count,
      }}
      consumerProtection={activeProvider?.consumerProtection ?? result.consumerProtection}
      providerChoice={providerChoice()}
      note={singleProviderNote}
      {...(result.priceNoteKey !== undefined && { priceNote: t(result.priceNoteKey) })}
      nextSteps={[
        t("billing-foundation.consent.step.paymentDetails"),
        result.firstChargeAtIso === undefined
          ? t("billing-foundation.consent.step.chargeNow")
          : t("billing-foundation.consent.step.chargeLater", {
              date: toInstant(result.firstChargeAtIso).toLocaleString(locale, {
                dateStyle: "long",
              }),
            }),
        t("billing-foundation.consent.step.planApplies", { plan: t(plan.labelKey) }),
      ]}
      onOrder={(consent) => ordering.orderWithConsent(tier, consent)}
      onConsentTextOutdated={onConsentTextOutdated}
    />
  );
}

function BillingPanel({
  subscriptionBox,
  planOffer,
}: {
  readonly subscriptionBox: boolean;
  readonly planOffer: boolean;
}): ReactNode {
  const t = useTranslation();
  const { Banner } = usePrimitives();
  const query = useQuery<BillingPlansResult | null>(
    SubscriptionFoundationQueries.billingPlans,
    {},
    { live: true },
  );
  const ordering = usePlanOrdering(query.data);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [switchRequested, setSwitchRequested] = useState(false);

  if (query.error !== null) {
    return (
      <Banner variant="error" testId="billing-plans-panel-error">
        {t(query.error.i18nKey, query.error.i18nParams)}
      </Banner>
    );
  }
  if (query.loading && !query.data) {
    return (
      <Banner variant="loading" testId="billing-plans-panel-loading">
        {t("kumiko.widget.loading")}
      </Banner>
    );
  }
  if (!query.data) return null;
  const result: BillingPlansResult = query.data;
  // Cards show the first provider's price; the dialog then follows the chosen one.
  const shownPlans = result.providers?.[0]?.plans ?? result.plans;
  const switchPlan = shownPlans.find((plan) => plan.tier === ordering.switchTier);
  const { consumerProtection } = result;
  const canCancelHere = consumerProtection !== undefined && canManageSubscription(result);
  const refetch = () => void query.refetch();
  const bookedTier = result.subscription?.tier;
  const canBookAgain = shownPlans.some(
    (plan) => plan.tier === bookedTier && plan.price !== null && result.enabled,
  );

  return (
    <div
      className="flex flex-col gap-4"
      data-testid={planOffer ? "billing-plans-panel" : "billing-subscription-panel"}
    >
      <BillingPlansNotices
        result={result}
        mutationError={ordering.mutationError}
        switchRequested={switchRequested}
        // An app that splits the panel in two shows the warning once, above the subscription.
        showOverLimit={subscriptionBox}
      />
      {subscriptionBox && (
        <BillingSubscriptionBox
          result={result}
          busy={ordering.redirecting}
          onPortal={ordering.handleManage}
          {...(canCancelHere && { onCancel: () => setCancelOpen(true) })}
          {...(canBookAgain &&
            bookedTier !== undefined && {
              onBookAgain: () => void ordering.handleAction(bookedTier, "checkout"),
            })}
        />
      )}
      {planOffer && (
        <BillingPlanGrid
          result={result}
          shownPlans={shownPlans}
          redirecting={ordering.redirecting}
          onAction={ordering.handleAction}
        />
      )}
      <PlanConsent result={result} ordering={ordering} onConsentTextOutdated={refetch} />
      {switchPlan !== undefined && (
        <PlanSwitchConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) ordering.setSwitchTier(null);
          }}
          tier={switchPlan.tier}
          fromPlanName={t(result.currentTier.labelKey)}
          toPlanName={t(switchPlan.labelKey)}
          consumerProtection={consumerProtection}
          onApplied={() => {
            ordering.setSwitchTier(null);
            setSwitchRequested(true);
            refetch();
          }}
          onConsentTextOutdated={refetch}
        />
      )}
      {subscriptionBox && canCancelHere && result.subscription !== null && (
        <CancelContractDialog
          open={cancelOpen}
          onOpenChange={setCancelOpen}
          onTerminated={refetch}
          planName={t(result.currentTier.labelKey)}
          periodEndIso={result.subscription.currentPeriodEnd}
          {...(result.endedNoteKey !== undefined && { endedNoteKey: result.endedNoteKey })}
          {...(result.endedEffects !== undefined && { endedEffects: result.endedEffects })}
          pastDue={result.subscription.status === SubscriptionStatuses.pastDue}
        />
      )}
    </div>
  );
}

export function BillingPlansPanel(_props: ExtensionSectionProps): ReactNode {
  return <BillingPanel subscriptionBox planOffer />;
}

export function BillingSubscriptionPanel(_props: ExtensionSectionProps): ReactNode {
  return <BillingPanel subscriptionBox planOffer={false} />;
}

export function BillingPlanOfferPanel(_props: ExtensionSectionProps): ReactNode {
  return <BillingPanel subscriptionBox={false} planOffer />;
}
