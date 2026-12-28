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
    ? [
        formatMoney(price.unitAmount, price.currency, { locale }),
        interval &&
          t(interval, {
            count: new Intl.NumberFormat(locale).format(price.intervalCount ?? 1),
          }),
      ]
        .filter(Boolean)
        .join(" ")
    : null;

  return (
    <Card testId={testId} className="bg-muted/40">
      <div className="flex flex-col items-start gap-4">
        <div className="flex flex-col gap-1">
          <Heading variant="group">{title}</Heading>
          <Text>{description}</Text>
        </div>
        <Card options={{ flat: true, padded: false, radius: "lg" }} className="w-full">
          <div className="flex flex-col divide-y sm:flex-row sm:divide-x sm:divide-y-0">
            <div className="flex flex-1 flex-col gap-1 p-4">
              <Text variant="muted">{t("billing-foundation.gate.current")}</Text>
              <Text>
                <strong className="font-semibold">{t(offer.currentTierLabelKey)}</strong>
              </Text>
            </div>
            <div className="flex flex-col gap-1 p-4 sm:flex-[2]">
              <Text variant="muted">{t("billing-foundation.gate.required")}</Text>
              <Text>
                <strong className="font-semibold">
                  {priceText === null
                    ? plan
                    : t("billing-foundation.gate.requiredWithPrice", { plan, price: priceText })}
                </strong>
              </Text>
              {priceText !== null && offer.priceNoteKey !== undefined && (
                <Text variant="muted">{t(offer.priceNoteKey)}</Text>
              )}
            </div>
          </div>
        </Card>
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
