import { useLocale, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { toInstant } from "@cosmicdrift/kumiko-renderer/headless";
import { cn, formatMoney } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import type { BillingPlansResult } from "../types.ts";
import { canManageSubscription } from "./billing-plan-grid.tsx";
import { SubscriptionStatuses } from "./constants.ts";
import { EndedEffectsList } from "./ended-effects-list.tsx";

type Money = { readonly amount: number; readonly currency: string };

function DetailColumn({
  label,
  detail,
  action,
}: {
  readonly label: string;
  readonly detail: string | undefined;
  readonly action?: ReactNode;
}): ReactNode {
  const { Text } = usePrimitives();
  return (
    <div className="flex flex-1 flex-wrap items-center justify-between gap-3 px-5 py-4">
      <div className="flex flex-col">
        <Text>
          <strong className="font-semibold">{label}</strong>
        </Text>
        {detail !== undefined && <Text variant="muted">{detail}</Text>}
      </div>
      {action}
    </div>
  );
}

function useBillingFormats() {
  const locale = useLocale().locale();
  return {
    date: (iso: string) => toInstant(iso).toLocaleString(locale, { dateStyle: "long" }),
    money: (value: Money) => formatMoney(value.amount, value.currency, { locale }),
  };
}

// The same list as in the cancel panel, so both places name the same losses.
function EndedNote({
  result,
  showsTitle,
}: {
  readonly result: BillingPlansResult;
  readonly showsTitle: boolean;
}): ReactNode {
  const t = useTranslation();
  const { Heading, Text } = usePrimitives();
  const { endedNoteKey, endedEffects } = result;
  if (endedEffects === undefined) {
    return endedNoteKey !== undefined && <Text>{t(endedNoteKey)}</Text>;
  }
  return (
    <div className="flex flex-col gap-2 pt-2">
      {showsTitle && <Heading variant="group">{t(endedEffects.titleKey)}</Heading>}
      <EndedEffectsList items={endedEffects.items} />
    </div>
  );
}

function PortalAction({
  labelKey,
  testId,
  leading = false,
  busy,
  onPortal,
}: {
  readonly labelKey: string;
  readonly testId: string;
  readonly leading?: boolean;
  readonly busy: boolean;
  readonly onPortal: () => Promise<void>;
}): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  return (
    <Button
      variant={leading ? "primary" : "secondary"}
      onClick={() => void onPortal()}
      disabled={busy}
      testId={testId}
    >
      {t(labelKey)}
    </Button>
  );
}

function SubscriptionHeadline({ result }: { readonly result: BillingPlansResult }): ReactNode {
  const t = useTranslation();
  const { date, money } = useBillingFormats();
  const { Heading, Text } = usePrimitives();
  const { subscription, billing } = result;
  const plan = t(result.currentTier.labelKey);
  const cancelAt = subscription?.terminal === true ? null : (subscription?.cancelAt ?? null);
  const pastDue =
    subscription?.terminal !== true && subscription?.status === SubscriptionStatuses.pastDue;
  if (subscription?.terminal === true) {
    return (
      <>
        <Heading variant="group" testId="billing-subscription-ended">
          {t("billing-foundation.subscription.endedOn", {
            date: date(subscription.cancelAt ?? subscription.currentPeriodEnd),
          })}
        </Heading>
        <Text>{t("billing-foundation.subscription.nowPlan", { plan })}</Text>
        <EndedNote result={result} showsTitle={false} />
      </>
    );
  }
  if (cancelAt !== null) {
    const received = billing?.cancellationReceivedAtIso;
    return (
      <>
        <Heading variant="group" testId="billing-plans-panel-cancel-scheduled">
          {t("billing-foundation.plans.cancelScheduled", { plan, date: date(cancelAt) })}
        </Heading>
        <Text>
          {received !== undefined &&
            `${t("billing-foundation.subscription.cancellationReceived", { date: date(received) })} `}
          {t("billing-foundation.subscription.unchangedUntilEnd")}
        </Text>
        <EndedNote result={result} showsTitle />
      </>
    );
  }
  return (
    <>
      {!result.enabled && (
        <>
          <Heading variant="group" testId="billing-plans-panel-disabled">
            {t("billing-foundation.plans.billingDisabled")}
          </Heading>
          <Text>{t("billing-foundation.plans.billingDisabledReason")}</Text>
        </>
      )}
      {result.enabled ? (
        <Heading variant="group">{t("billing-foundation.subscription.current", { plan })}</Heading>
      ) : (
        <Text>{t("billing-foundation.subscription.keepsRunning", { plan })}</Text>
      )}
      {!pastDue && billing?.nextCharge !== undefined && (
        <Text testId="billing-subscription-next-charge">
          {t("billing-foundation.subscription.nextCharge", {
            amount: money(billing.nextCharge),
            date: date(billing.nextCharge.atIso),
          })}
        </Text>
      )}
      {result.enabled && subscription === null && result.onFreeTier === true && (
        <Text>{t("billing-foundation.subscription.freeNote")}</Text>
      )}
    </>
  );
}

/** Payment method, invoices, plan change and cancellation, one column each. */
function SubscriptionColumns({
  result,
  subscription,
  busy,
  onPortal,
  onCancel,
}: {
  readonly result: BillingPlansResult;
  readonly subscription: NonNullable<BillingPlansResult["subscription"]>;
  readonly busy: boolean;
  readonly onPortal: () => Promise<void>;
  readonly onCancel: (() => void) | undefined;
}): ReactNode {
  const t = useTranslation();
  const { date } = useBillingFormats();
  const { Button } = usePrimitives();
  const { billing } = result;
  const invoice = billing?.lastInvoice;
  const ended = subscription.terminal === true;
  const cancelAt = ended ? null : (subscription.cancelAt ?? null);
  const pastDue = !ended && subscription.status === SubscriptionStatuses.pastDue;
  const portal = { busy, onPortal };
  return (
    <div className="flex flex-col divide-y border-t lg:flex-row lg:divide-x lg:divide-y-0">
      {result.canPurchase && !ended && cancelAt === null && (
        <DetailColumn
          label={t("billing-foundation.subscription.paymentMethod")}
          detail={
            billing?.paymentMethod &&
            t("billing-foundation.subscription.paymentMethodCard", {
              brand: billing.paymentMethod.brand.toUpperCase(),
              last4: billing.paymentMethod.last4,
            })
          }
          action={
            !pastDue && (
              <PortalAction
                {...portal}
                labelKey="billing-foundation.subscription.change"
                testId="billing-subscription-change-payment"
              />
            )
          }
        />
      )}
      {result.canPurchase && (
        <DetailColumn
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
          action={
            <PortalAction
              {...portal}
              labelKey="billing-foundation.subscription.view"
              testId="billing-subscription-view-invoices"
            />
          }
        />
      )}
      {result.canPurchase && cancelAt !== null && (
        <DetailColumn
          label={t("billing-foundation.subscription.changePlan")}
          detail={t("billing-foundation.subscription.switchAfterWithdraw")}
        />
      )}
      {cancelAt === null && onCancel !== undefined && (
        <DetailColumn
          label={t("billing-foundation.subscription.cancel")}
          detail={
            result.freeTierLabelKey === undefined
              ? t("billing-foundation.subscription.cancelAt", {
                  date: date(subscription.currentPeriodEnd),
                })
              : t("billing-foundation.subscription.cancelAtThenFree", {
                  date: date(subscription.currentPeriodEnd),
                  plan: t(result.freeTierLabelKey),
                })
          }
          action={
            <Button variant="secondary" onClick={onCancel} testId="billing-plans-cancel-contract">
              {t("billing-foundation.cancel.open")}
            </Button>
          }
        />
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
  const { date, money } = useBillingFormats();
  const { Button, Card, Text } = usePrimitives();
  const { subscription, billing } = result;
  const plan = t(result.currentTier.labelKey);

  const ended = subscription?.terminal === true;
  const cancelAt = ended ? null : (subscription?.cancelAt ?? null);
  const pastDue = !ended && subscription?.status === SubscriptionStatuses.pastDue;
  const invoice = billing?.lastInvoice;

  function leadingAction(): ReactNode {
    if (!result.canPurchase) return null;
    if (subscription?.terminal === true && onBookAgain !== undefined) {
      const booked = result.plans.find((entry) => entry.tier === subscription.tier);
      return (
        <Button onClick={onBookAgain} disabled={busy} testId="billing-subscription-book-again">
          {t("billing-foundation.subscription.bookAgain", {
            plan: booked === undefined ? plan : t(booked.labelKey),
          })}
        </Button>
      );
    }
    if (pastDue) {
      return (
        <PortalAction
          labelKey="billing-foundation.subscription.changePaymentMethod"
          testId="billing-subscription-change-payment"
          leading
          busy={busy}
          onPortal={onPortal}
        />
      );
    }
    if (cancelAt !== null && canManageSubscription(result)) {
      return (
        <PortalAction
          labelKey="billing-foundation.plans.reactivate"
          testId="billing-subscription-reactivate"
          leading
          busy={busy}
          onPortal={onPortal}
        />
      );
    }
    return null;
  }

  const waitsForAttention = cancelAt !== null || !result.enabled;
  return (
    <Card testId="billing-subscription" options={{ padded: false }}>
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-4 px-5 py-5",
          pastDue && "bg-status-bad-surface",
          !pastDue && waitsForAttention && "bg-status-warn-surface",
        )}
      >
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
          <SubscriptionHeadline result={result} />
          {pastDue && (
            <Text testId="billing-plans-panel-past-due">
              {t("billing-foundation.plans.pastDue")}{" "}
              {invoice?.open === true &&
                `${t("billing-foundation.subscription.paymentOpen", {
                  amount: money(invoice),
                  date: date(invoice.atIso),
                })} `}
              {t("billing-foundation.subscription.paymentFix", { plan })}
            </Text>
          )}
          {!result.enabled && (ended || cancelAt !== null) && (
            <Text testId="billing-plans-panel-disabled">
              {t("billing-foundation.plans.billingDisabled")}{" "}
              {t("billing-foundation.plans.billingDisabledReason")}
            </Text>
          )}
          {!result.canPurchase && (
            <Text variant="muted" testId="billing-plans-panel-readonly">
              {t("billing-foundation.plans.purchaseNotAllowed")}
            </Text>
          )}
        </div>
        {leadingAction()}
      </div>
      {subscription !== null && (result.canPurchase || onCancel !== undefined) && (
        <SubscriptionColumns
          result={result}
          subscription={subscription}
          busy={busy}
          onPortal={onPortal}
          onCancel={onCancel}
        />
      )}
    </Card>
  );
}
