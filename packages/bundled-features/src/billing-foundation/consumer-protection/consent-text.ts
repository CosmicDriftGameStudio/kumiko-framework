import { createHash } from "node:crypto";
import { type ConsumerProtectionOptions, isLegalLinkSet, type LegalLinkSet } from "../types.ts";
import type { ConsentLocale } from "../web/consumer-protection/consent-locale.ts";
import { type ConsumerAddressForm, DEFAULT_CONSUMER_ADDRESS_FORM } from "./address-form.ts";

export {
  CONSENT_LOCALES,
  type ConsentLocale,
  FALLBACK_CONSENT_LOCALE,
  resolveConsentLocale,
} from "../web/consumer-protection/consent-locale.ts";

// Legal texts, deliberately inline de/en: the wording is part of the recorded
// consent, so it cannot follow the en-only i18n convention.
export type ConsentTexts = {
  readonly earlyPerformance: string;
  readonly withdrawalLoss: string;
  readonly subscriptionSubmitMessage: string;
  readonly paymentSubmitMessage: string;
};

export const CONSENT_TEXTS: Readonly<Record<ConsentLocale, ConsentTexts>> = {
  de: {
    earlyPerformance:
      "Ich verlange ausdrücklich, dass der Anbieter vor Ablauf der Widerrufsfrist mit der Ausführung des Vertrags beginnt. Widerrufe ich danach, zahle ich für die bis zum Widerruf erbrachten Leistungen einen anteiligen Betrag (Wertersatz).",
    withdrawalLoss:
      "Ich nehme zur Kenntnis, dass ich mein Widerrufsrecht verliere, sobald der Vertrag von dem Anbieter vollständig erfüllt ist, bei digitalen Inhalten sobald die Ausführung begonnen hat, nachdem ich ausdrücklich zugestimmt habe und bestätigt habe, dass ich dadurch mein Widerrufsrecht verliere.",
    subscriptionSubmitMessage:
      "Kostenpflichtiges Abonnement: Es verlängert sich zum Ende jedes Abrechnungszeitraums automatisch, bis du es kündigst. Du kannst jederzeit zum Ende des laufenden Zeitraums kündigen.",
    paymentSubmitMessage:
      "Kostenpflichtige Einmalzahlung: Mit Klick auf den Button verpflichtest du dich zur Zahlung.",
  },
  en: {
    earlyPerformance:
      "I expressly request that the provider begins performing the contract before the withdrawal period has expired. If I then withdraw, I pay a proportionate amount for the services provided up to the withdrawal.",
    withdrawalLoss:
      "I acknowledge that I lose my right of withdrawal once the provider has fully performed the contract, and for digital content once performance has begun, after I have expressly consented and confirmed that I lose my right of withdrawal as a result.",
    subscriptionSubmitMessage:
      "Paid subscription: it renews automatically at the end of each billing period until you cancel. You can cancel at any time, effective at the end of the current period.",
    paymentSubmitMessage: "Paid one-off payment: by clicking the button you commit to paying.",
  },
};

const FORMAL_GERMAN_CONSENT_TEXTS: ConsentTexts = {
  ...CONSENT_TEXTS.de,
  subscriptionSubmitMessage:
    "Kostenpflichtiges Abonnement: Es verlängert sich zum Ende jedes Abrechnungszeitraums automatisch, bis Sie es kündigen. Sie können jederzeit zum Ende des laufenden Zeitraums kündigen.",
  paymentSubmitMessage:
    "Kostenpflichtige Einmalzahlung: Mit Klick auf den Button verpflichten Sie sich zur Zahlung.",
};

/** English has no formal variant; `"formal"` only changes the German wording. */
export function consentTexts(
  locale: ConsentLocale,
  addressForm: ConsumerAddressForm = DEFAULT_CONSUMER_ADDRESS_FORM,
): ConsentTexts {
  return locale === "de" && addressForm === "formal"
    ? FORMAL_GERMAN_CONSENT_TEXTS
    : CONSENT_TEXTS[locale];
}

const DOCUMENTS_ACKNOWLEDGEMENT_TEXTS: Readonly<
  Record<ConsentLocale, { readonly withRefund: string; readonly withoutRefund: string }>
> = {
  de: {
    withRefund:
      "Ich habe die AGB und die Erstattungsrichtlinie gelesen und bin mit ihnen einverstanden.",
    withoutRefund: "Ich habe die AGB gelesen und bin mit ihnen einverstanden.",
  },
  en: {
    withRefund: "I have read and agree to the Terms and the Refund Policy.",
    withoutRefund: "I have read and agree to the Terms.",
  },
};

export function legalLinksPerLocale(
  legalLinks: ConsumerProtectionOptions["legalLinks"],
): Readonly<Record<ConsentLocale, LegalLinkSet>> {
  return isLegalLinkSet(legalLinks) ? { de: legalLinks, en: legalLinks } : legalLinks;
}

function providerRefundLink(
  options: ConsumerProtectionOptions,
  providerName: string | undefined,
  locale: ConsentLocale,
): string | undefined {
  const own = providerName === undefined ? undefined : options.providerTexts?.[providerName];
  if (own?.refundLink === undefined) return undefined;
  return typeof own.refundLink === "string" ? own.refundLink : own.refundLink[locale];
}

export function hasProviderRefundLink(
  options: ConsumerProtectionOptions,
  providerName: string | undefined,
): boolean {
  return (
    providerName !== undefined && options.providerTexts?.[providerName]?.refundLink !== undefined
  );
}

/** The provider's own refund link, else the global `legalLinks.refund`. */
export function refundLinkFor(
  options: ConsumerProtectionOptions,
  locale: ConsentLocale,
  providerName?: string,
): string | undefined {
  return (
    providerRefundLink(options, providerName, locale) ??
    legalLinksPerLocale(options.legalLinks)[locale].refund
  );
}

export function legalLinksFor(
  options: ConsumerProtectionOptions,
  providerName?: string,
): Readonly<Record<ConsentLocale, LegalLinkSet>> {
  const base = legalLinksPerLocale(options.legalLinks);
  if (!hasProviderRefundLink(options, providerName)) return base;
  const withRefund = (locale: ConsentLocale): LegalLinkSet => ({
    ...base[locale],
    ...(providerRefundLink(options, providerName, locale) !== undefined && {
      refund: providerRefundLink(options, providerName, locale),
    }),
  });
  return { de: withRefund("de"), en: withRefund("en") };
}

/** The documents checkbox text for a locale, or undefined when the app did not
 *  opt in. The variant follows whether the provider (or the locale) has a refund link. */
export function documentsAcknowledgementTextFor(
  options: ConsumerProtectionOptions,
  locale: ConsentLocale,
  providerName?: string,
): string | undefined {
  if (!options.documentsAcknowledgement) return undefined;
  const texts = DOCUMENTS_ACKNOWLEDGEMENT_TEXTS[locale];
  return refundLinkFor(options, locale, providerName) !== undefined
    ? texts.withRefund
    : texts.withoutRefund;
}

const CONSENT_TEXT_VERSION_LENGTH = 16;

export type ConsentCheckboxTexts = Pick<ConsentTexts, "earlyPerformance" | "withdrawalLoss">;

// A recorded consent stores only the hash; superseded wordings stay here forever so every
// stored version resolves to the text the buyer ticked. Literals, not references to CONSENT_TEXTS.
const SUPERSEDED_CONSENT_CHECKBOX_TEXTS: readonly Readonly<
  Record<ConsentLocale, ConsentCheckboxTexts>
>[] = [
  {
    de: {
      earlyPerformance:
        "Ich verlange ausdrücklich, dass der Anbieter vor Ablauf der Widerrufsfrist mit der Ausführung des Vertrags beginnt.",
      withdrawalLoss:
        "Ich nehme zur Kenntnis, dass ich mein Widerrufsrecht verliere, sobald der Vertrag von dem Anbieter vollständig erfüllt ist, bei digitalen Inhalten sobald die Ausführung begonnen hat, nachdem ich ausdrücklich zugestimmt habe und bestätigt habe, dass ich dadurch mein Widerrufsrecht verliere.",
    },
    en: {
      earlyPerformance:
        "I expressly request that the provider begins performing the contract before the withdrawal period has expired.",
      withdrawalLoss:
        "I acknowledge that I lose my right of withdrawal once the provider has fully performed the contract, and for digital content once performance has begun, after I have expressly consented and confirmed that I lose my right of withdrawal as a result.",
    },
  },
];

// The documents text joins the hash only when shown, so apps without the opt-in keep their version.
function hashCheckboxTexts(
  { earlyPerformance, withdrawalLoss }: ConsentCheckboxTexts,
  documentsAcknowledgementText?: string,
): string {
  const hash = createHash("sha256").update(`${earlyPerformance}\n${withdrawalLoss}`);
  if (documentsAcknowledgementText !== undefined) hash.update(`\n${documentsAcknowledgementText}`);
  return hash.digest("hex").slice(0, CONSENT_TEXT_VERSION_LENGTH);
}

export function consentTextVersion(
  locale: ConsentLocale,
  documentsAcknowledgementText?: string,
): string {
  return hashCheckboxTexts(consentTexts(locale), documentsAcknowledgementText);
}

/** The checkbox wording the buyer saw for a stored version: the current generation, then every
 *  superseded one. Undefined when no generation hashes to it. */
export function recordedConsentCheckboxTexts(
  version: string,
  locale: ConsentLocale,
  documentsAcknowledgementText?: string,
): ConsentCheckboxTexts | undefined {
  const generations = [
    CONSENT_TEXTS[locale],
    ...SUPERSEDED_CONSENT_CHECKBOX_TEXTS.map((generation) => generation[locale]),
  ];
  return generations.find(
    (texts) => hashCheckboxTexts(texts, documentsAcknowledgementText) === version,
  );
}

export function submitMessageFor(
  locale: ConsentLocale,
  mode: "subscription" | "payment",
  addressForm?: ConsumerAddressForm,
): string {
  const texts = consentTexts(locale, addressForm);
  return mode === "subscription" ? texts.subscriptionSubmitMessage : texts.paymentSubmitMessage;
}
