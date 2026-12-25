// Stands where a feature would be, for a tenant whose plan does not include it.
// Web only: native apps must not lead to a purchase (store rules).

import {
  useLocale,
  useNav,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { formatMoney } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import type { PlanOffer } from "../types.ts";
import { BILLING_PLANS_SCREEN_ID, SubscriptionFoundationQueries } from "./constants.ts";
import { intervalKey } from "./plan-price.ts";

export type PlanGateProps = {
  /** What the feature is, already translated. */
  readonly title: string;
  /** What it does for the user, already translated. */
  readonly description: string;
  /** `labelKey` of the catalog benefit that stands for the feature. */
  readonly feature: string;
  /** Screen with the plans, when the app composes its own billing screen. */
  readonly billingScreenId?: string;
  readonly testId?: string;
};

export function PlanGate({
  title,
  description,
  feature,
  billingScreenId = BILLING_PLANS_SCREEN_ID,
  testId = "plan-gate",
}: PlanGateProps): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const nav = useNav();
  const { Banner, Button, Card, Heading, Text } = usePrimitives();
  const query = useQuery<PlanOffer | null>(SubscriptionFoundationQueries.planOffer, {});

  if (query.error !== null) {
    return (
      <Banner variant="error" testId={`${testId}-error`}>
        {t(query.error.i18nKey, query.error.i18nParams)}
      </Banner>
    );
  }
  const offer = query.data;
  if (!offer) return null;

  const requiredTier = offer.features.find((entry) => entry.labelKey === feature)?.requiredTier;
  const required = offer.plans.find((entry) => entry.tier === requiredTier);
  if (!required) throw new Error(`PlanGate: no catalog plan lists the benefit "${feature}"`);
  const plan = t(required.labelKey);
  const price = required.price;
  const interval = price ? intervalKey(price) : undefined;
  const priceText = price
    ? [formatMoney(price.unitAmount, price.currency, { locale }), interval && t(interval)]
        .filter(Boolean)
        .join(" ")
    : null;

  return (
    <Card testId={testId}>
      <div className="flex flex-col items-start gap-2">
        <Heading>{t("billing-foundation.gate.title", { feature: title })}</Heading>
        <Text>{description}</Text>
        <Text testId={`${testId}-current`}>
          {t("billing-foundation.gate.current", { plan: t(offer.currentTierLabelKey) })}
        </Text>
        <Text testId={`${testId}-required`}>
          {priceText === null
            ? t("billing-foundation.gate.required", { plan })
            : t("billing-foundation.gate.requiredWithPrice", { plan, price: priceText })}
        </Text>
        {priceText !== null && offer.priceNoteKey !== undefined && (
          <Text variant="muted">{t(offer.priceNoteKey)}</Text>
        )}
        {offer.canPurchase ? (
          <Button
            onClick={() => nav.navigate({ screenId: billingScreenId })}
            testId={`${testId}-view`}
          >
            {t("billing-foundation.gate.view", { plan })}
          </Button>
        ) : (
          <Text variant="muted" testId={`${testId}-ask-admin`}>
            {t("billing-foundation.gate.askAdmin")}
          </Text>
        )}
      </div>
    </Card>
  );
}
