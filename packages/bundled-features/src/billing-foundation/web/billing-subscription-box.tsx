import { useLocale, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { toInstant } from "@cosmicdrift/kumiko-renderer/headless";
import { formatMoney } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import type { BillingPlansResult } from "../types.ts";
import { canManageSubscription } from "./billing-plan-grid.tsx";
import { SubscriptionStatuses } from "./constants.ts";

function Row({
  label,
  detail,
  action,
}: {
  readonly label: string;
  readonly detail: string | undefined;
  readonly action: ReactNode;
}): ReactNode {
  const { Text } = usePrimitives();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-col">
        <Text>{label}</Text>
        {detail !== undefined && <Text variant="muted">{detail}</Text>}
      </div>
      {action}
    </div>
  );
}

type Money = { readonly amount: number; readonly currency: string };

/** The headline: the plan that runs, the cancellation that was filed, or how it ended. */
function PlanStatus({
  result,
  date,
  money,
}: {
  readonly result: BillingPlansResult;
  readonly date: (iso: string) => string;
  readonly money: (value: Money) => string;
}): ReactNode {
  const t = useTranslation();
  const { Heading, Text } = usePrimitives();
  const { subscription, billing, endedNoteKey } = result;
  const plan = t(result.currentTier.labelKey);
  const note = endedNoteKey !== undefined && <Text>{t(endedNoteKey)}</Text>;
  if (subscription?.terminal === true) {
    return (
      <div className="flex flex-col gap-1">
        <Heading testId="billing-subscription-ended">
          {t("billing-foundation.subscription.endedOn", {
            date: date(subscription.cancelAt ?? subscription.currentPeriodEnd),
          })}
        </Heading>
        <Text>{t("billing-foundation.subscription.nowPlan", { plan })}</Text>
        {note}
      </div>
    );
  }
  const cancelAt = subscription?.cancelAt ?? null;
  if (cancelAt !== null) {
    const received = billing?.cancellationReceivedAtIso;
    return (
      <div className="flex flex-col gap-1">
        <Heading testId="billing-plans-panel-cancel-scheduled">
          {t("billing-foundation.plans.cancelScheduled", { plan, date: date(cancelAt) })}
        </Heading>
        {received !== undefined && (
          <Text>
            {t("billing-foundation.subscription.cancellationReceived", { date: date(received) })}
          </Text>
        )}
        <Text>{t("billing-foundation.subscription.unchangedUntilEnd")}</Text>
        {note}
      </div>
    );
  }
  const pastDue = subscription?.status === SubscriptionStatuses.pastDue;
  return (
    <div className="flex flex-col gap-1">
      <Heading>{t("billing-foundation.subscription.current", { plan })}</Heading>
      {!pastDue && billing?.nextCharge !== undefined && (
        <Text testId="billing-subscription-next-charge">
          {t("billing-foundation.subscription.nextCharge", {
            amount: money(billing.nextCharge),
            date: date(billing.nextCharge.atIso),
          })}
        </Text>
      )}
    </div>
  );
}

/** Which plan runs, what is charged when, the invoices and the cancellation in one place.
 *  A detail the provider does not report leaves its sentence out. */
export function BillingSubscriptionBox({
  result,
  busy,
  onPortal,
  onCancel,
  onBookAgain,
}: {
  readonly result: BillingPlansResult;
  readonly busy: boolean;
  readonly onPortal: () => Promise<void>;
  readonly onCancel?: () => void;
  readonly onBookAgain?: () => void;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Banner, Button, Card, Text } = usePrimitives();
  const { subscription, billing } = result;
  const date = (iso: string) => toInstant(iso).toLocaleString(locale, { dateStyle: "long" });
  const money = (value: Money) => formatMoney(value.amount, value.currency, { locale });
  const plan = t(result.currentTier.labelKey);

  const ended = subscription?.terminal === true;
  const cancelAt = ended ? null : (subscription?.cancelAt ?? null);
  const pastDue = !ended && subscription?.status === SubscriptionStatuses.pastDue;
  const canManage = canManageSubscription(result);
  const invoice = billing?.lastInvoice;
  const openPortal = () => void onPortal();
  const portalButton = (labelKey: string, testId: string) => (
    <Button variant="secondary" onClick={openPortal} disabled={busy} testId={testId}>
      {t(labelKey)}
    </Button>
  );

  return (
    <Card testId="billing-subscription" className="p-4">
      <div className="flex flex-col gap-3">
        <Text variant="muted">{t("billing-foundation.subscription.heading")}</Text>
        <PlanStatus result={result} date={date} money={money} />
        {pastDue && (
          <Banner variant="error" testId="billing-plans-panel-past-due">
            {t("billing-foundation.plans.pastDue")}{" "}
            {invoice?.open === true &&
              `${t("billing-foundation.subscription.paymentOpen", {
                amount: money(invoice),
                date: date(invoice.atIso),
              })} `}
            {t("billing-foundation.subscription.paymentFix", { plan })}
          </Banner>
        )}
        {!result.enabled && (
          <Banner variant="info" testId="billing-plans-panel-disabled">
            {t("billing-foundation.plans.billingDisabled")}
          </Banner>
        )}
        {!result.canPurchase && (
          <Banner variant="info" testId="billing-plans-panel-readonly">
            {t("billing-foundation.plans.purchaseNotAllowed")}
          </Banner>
        )}
        {cancelAt !== null && canManage && (
          <div className="flex flex-col items-start gap-1">
            {portalButton("billing-foundation.plans.reactivate", "billing-subscription-reactivate")}
            <Text variant="muted">{t("billing-foundation.subscription.switchAfterWithdraw")}</Text>
          </div>
        )}
        {ended && onBookAgain !== undefined && result.canPurchase && (
          <div>
            <Button onClick={onBookAgain} disabled={busy} testId="billing-subscription-book-again">
              {t("billing-foundation.subscription.bookAgain", {
                plan: t(
                  result.plans.find((p) => p.tier === subscription?.tier)?.labelKey ??
                    result.currentTier.labelKey,
                ),
              })}
            </Button>
          </div>
        )}
        {subscription !== null && result.canPurchase && (
          <>
            {!ended && (
              <Row
                label={t("billing-foundation.subscription.paymentMethod")}
                detail={
                  billing?.paymentMethod &&
                  t("billing-foundation.subscription.paymentMethodCard", {
                    brand: billing.paymentMethod.brand.toUpperCase(),
                    last4: billing.paymentMethod.last4,
                  })
                }
                action={portalButton(
                  pastDue
                    ? "billing-foundation.subscription.changePaymentMethod"
                    : "billing-foundation.subscription.change",
                  "billing-subscription-change-payment",
                )}
              />
            )}
            <Row
              label={t("billing-foundation.subscription.invoices")}
              detail={
                invoice &&
                t(
                  invoice.open
                    ? "billing-foundation.subscription.openInvoice"
                    : "billing-foundation.subscription.lastInvoice",
                  { date: date(invoice.atIso) },
                )
              }
              action={portalButton(
                "billing-foundation.subscription.view",
                "billing-subscription-view-invoices",
              )}
            />
          </>
        )}
        {cancelAt === null && subscription !== null && onCancel !== undefined && (
          <Row
            label={t("billing-foundation.subscription.cancel")}
            detail={t("billing-foundation.subscription.cancelAt", {
              date: date(subscription.currentPeriodEnd),
            })}
            action={
              <Button variant="secondary" onClick={onCancel} testId="billing-plans-cancel-contract">
                {t("billing-foundation.cancel.open")}
              </Button>
            }
          />
        )}
      </div>
    </Card>
  );
}
