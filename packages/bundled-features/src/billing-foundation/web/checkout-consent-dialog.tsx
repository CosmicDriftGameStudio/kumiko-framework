import { useLocale, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { WriteResult } from "@cosmicdrift/kumiko-renderer/headless";
import { ChoiceCards } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useState } from "react";
import type { BillingPlansResult } from "../types.ts";
import { BillingSheet } from "./billing-sheet.tsx";
import { ConsentCheckboxes, ConsentLinks, useConsentFieldState } from "./consent-fields.tsx";
import { resolveConsentLocale } from "./consumer-protection/consent-locale.ts";

export const CONSENT_TEXT_OUTDATED_CODE = "consent_text_outdated";

type ConsumerProtectionView = NonNullable<BillingPlansResult["consumerProtection"]>;

export type CheckoutConsentPayload = {
  readonly earlyPerformanceRequested: true;
  readonly withdrawalLossAcknowledged: true;
  readonly documentsAcknowledged?: true;
  readonly consentTextVersion: string;
  readonly locale: string;
};

export type CheckoutConsentDialogProps = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly planName: string;
  readonly price: {
    readonly amount: string;
    /** "/ month" behind the amount. */
    readonly period?: string;
    readonly renewalKey?: string;
    readonly count?: string;
  };
  /** Without it the dialog shows no legal links and no consent checkboxes and orders without a consent. */
  readonly consumerProtection?: ConsumerProtectionView;
  /** Several providers to pick from; the parent follows `value` for price and order. */
  readonly providerChoice?: {
    readonly options: readonly {
      readonly value: string;
      readonly title: string;
      readonly description?: string;
      readonly aside?: string;
    }[];
    readonly value: string;
    readonly onChange: (value: string) => void;
  };
  /** Provider note under the price line when there is no provider choice. */
  readonly note?: string;
  /** What the price includes, e.g. the VAT sentence. */
  readonly priceNote?: string;
  /** What happens after the order click, one sentence per step. */
  readonly nextSteps?: readonly string[];
  /** A checkout answers `{ url }` and the page redirects, so the dialog stays busy after success.
   *  A charge without redirect (`requireChargeConsent`) passes `onOrdered` to end that state. */
  readonly onOrder: (consent: CheckoutConsentPayload | undefined) => Promise<WriteResult<unknown>>;
  readonly onOrdered?: () => void;
  readonly onConsentTextOutdated: () => void;
};

// biome-ignore lint/plugin: Uses usePrimitives().Drawer internally, name is a billing domain action, not a primitive reimplementation
export function CheckoutConsentDialog({
  open,
  onOpenChange,
  planName,
  price,
  consumerProtection,
  providerChoice,
  note,
  priceNote,
  nextSteps,
  onOrder,
  onOrdered,
  onConsentTextOutdated,
}: CheckoutConsentDialogProps): ReactNode {
  const t = useTranslation();
  const uiLocale = useLocale().locale();
  const { Heading, StepList, Text, Button, Banner } = usePrimitives();
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const consentLocale = resolveConsentLocale(uiLocale);
  const texts = consumerProtection?.consentTexts[consentLocale];
  const legalLinks = consumerProtection?.legalLinks[consentLocale];
  const consentFields = useConsentFieldState(texts);
  const consentGiven = consumerProtection === undefined || consentFields.allGiven;

  async function order(): Promise<void> {
    setSubmitting(true);
    setErrorText(null);
    const result = await onOrder(consentFields.buildPayload(consentLocale));
    if (result.isSuccess) {
      if (onOrdered !== undefined) {
        setSubmitting(false);
        consentFields.reset();
        onOrdered();
      }
      return;
    }
    setSubmitting(false);
    setErrorText(t(result.error.i18nKey, result.error.i18nParams));
    if (result.error.code === CONSENT_TEXT_OUTDATED_CODE) {
      consentFields.reset();
      onConsentTextOutdated();
    }
  }

  // skip: a closed panel renders nothing
  if (!open) return null;

  const footer = (
    <>
      {!consentGiven && (
        <div className="mr-auto">
          <Text variant="muted" testId="checkout-consent-missing">
            {t("billing-foundation.consent.checkBoxesFirst")}
          </Text>
        </div>
      )}
      <Button
        variant="secondary"
        disabled={submitting}
        onClick={() => onOpenChange(false)}
        testId="checkout-consent-cancel"
      >
        {t("billing-foundation.consent.back")}
      </Button>
      <Button
        disabled={!consentGiven || submitting}
        loading={submitting}
        onClick={order}
        testId="checkout-consent-order"
      >
        {t("billing-foundation.consent.order")}
      </Button>
    </>
  );

  return (
    <BillingSheet
      onOpenChange={onOpenChange}
      title={t("billing-foundation.consent.title")}
      testId="checkout-consent-dialog"
      footer={footer}
    >
      {providerChoice !== undefined && (
        <div className="flex flex-col gap-2">
          <Text variant="muted">{t("billing-foundation.consent.chooseProvider")}</Text>
          <ChoiceCards
            value={providerChoice.value}
            options={providerChoice.options}
            onChange={providerChoice.onChange}
            ariaLabel={t("billing-foundation.consent.chooseProvider")}
            testId="checkout-provider-choice"
          />
        </div>
      )}
      <div
        className="flex flex-col gap-1 rounded-lg border p-4"
        data-testid="checkout-consent-summary"
      >
        <Heading variant="group">{planName}</Heading>
        <div className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-muted-foreground">
          <span className="text-2xl font-bold text-foreground">{price.amount}</span>
          {price.period !== undefined && <span>{price.period}</span>}
        </div>
        {priceNote !== undefined && <Text variant="muted">{priceNote}</Text>}
        {price.renewalKey !== undefined && (
          <>
            <Text variant="muted">
              {t(price.renewalKey, price.count !== undefined ? { count: price.count } : undefined)}
            </Text>
            <Text variant="muted">{t("billing-foundation.consent.cancelAnytime")}</Text>
          </>
        )}
        {note !== undefined && (
          <Text variant="muted" testId="checkout-consent-note">
            {note}
          </Text>
        )}
      </div>
      {nextSteps !== undefined && (
        <div className="flex flex-col gap-2">
          <Heading variant="group">{t("billing-foundation.consent.nextStepsHeading")}</Heading>
          <StepList
            items={nextSteps.map((title) => ({ id: title, title }))}
            testId="checkout-next-steps"
          />
        </div>
      )}
      {legalLinks !== undefined && <ConsentLinks legalLinks={legalLinks} />}
      {texts !== undefined && (
        <ConsentCheckboxes
          idPrefix="consent"
          texts={texts}
          state={consentFields}
          disabled={submitting}
        />
      )}
      {errorText !== null && (
        <Banner variant="error" testId="checkout-consent-error">
          {errorText}
        </Banner>
      )}
    </BillingSheet>
  );
}
