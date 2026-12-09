import { escapeHtml, escapeHtmlAttr } from "@cosmicdrift/kumiko-renderer/headless";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { Marked } from "marked";
import {
  isAllowedDocumentUrlHref,
  isDocumentPlaceholderHref,
} from "../../template-resolver/index.ts";
import type { CheckoutConsentRecordedPayload } from "../events.ts";
import { type ConsumerAddressForm, DEFAULT_CONSUMER_ADDRESS_FORM } from "./address-form.ts";
import {
  type ConsentCheckboxTexts,
  type ConsentLocale,
  resolveConsentLocale,
} from "./consent-text.ts";

// Inline de/en like the consent texts: the confirmation repeats the legal
// wording the buyer agreed to, so it cannot follow the en-only i18n convention.
type ConfirmationLabels = {
  readonly subject: string;
  readonly intro: string;
  readonly plan: string;
  readonly item: string;
  readonly oneOffPayment: string;
  readonly price: string;
  readonly oneOff: string;
  readonly contractStart: string;
  readonly currentPeriodEnd: string;
  readonly consentHeading: string;
  readonly consentGivenAt: string;
  readonly consentTextVersion: string;
  readonly termsHeading: string;
  readonly contact: string;
  readonly intervals: Readonly<Record<string, { one: string; many: string }>>;
  readonly every: string;
};

export const CONFIRMATION_LABELS: Readonly<Record<ConsentLocale, ConfirmationLabels>> = {
  de: {
    subject: "Vertragsbestätigung",
    intro:
      "Vielen Dank für deine Bestellung. Hiermit bestätigen wir den Vertragsschluss mit folgendem Inhalt.",
    plan: "Tarif",
    item: "Leistung",
    oneOffPayment: "Einmalzahlung",
    price: "Preis",
    oneOff: "einmalig",
    contractStart: "Vertragsbeginn",
    currentPeriodEnd: "Aktueller Abrechnungszeitraum bis",
    consentHeading: "Deine Zustimmungen",
    consentGivenAt: "Erteilt am",
    consentTextVersion: "Version des Zustimmungstexts",
    termsHeading: "Allgemeine Geschäftsbedingungen",
    contact: "Fragen zu deinem Vertrag richtest du bitte an",
    every: "alle",
    intervals: {
      day: { one: "Tag", many: "Tage" },
      week: { one: "Woche", many: "Wochen" },
      month: { one: "Monat", many: "Monate" },
      year: { one: "Jahr", many: "Jahre" },
    },
  },
  en: {
    subject: "Contract confirmation",
    intro:
      "Thank you for your order. We hereby confirm the conclusion of the contract with the following content.",
    plan: "Plan",
    item: "Item",
    oneOffPayment: "One-off payment",
    price: "Price",
    oneOff: "one-off",
    contractStart: "Contract start",
    currentPeriodEnd: "Current billing period ends",
    consentHeading: "Your consents",
    consentGivenAt: "Given on",
    consentTextVersion: "Consent text version",
    termsHeading: "Terms and conditions",
    contact: "Questions about your contract go to",
    every: "every",
    intervals: {
      day: { one: "day", many: "days" },
      week: { one: "week", many: "weeks" },
      month: { one: "month", many: "months" },
      year: { one: "year", many: "years" },
    },
  },
};

const FORMAL_GERMAN_CONFIRMATION_LABELS: ConfirmationLabels = {
  ...CONFIRMATION_LABELS.de,
  intro:
    "Vielen Dank für Ihre Bestellung. Hiermit bestätigen wir den Vertragsschluss mit folgendem Inhalt.",
  consentHeading: "Ihre Zustimmungen",
  contact: "Fragen zu Ihrem Vertrag richten Sie bitte an",
};

/** English has no formal variant; `"formal"` only changes the German wording. */
export function confirmationLabels(
  locale: ConsentLocale,
  addressForm: ConsumerAddressForm = DEFAULT_CONSUMER_ADDRESS_FORM,
): ConfirmationLabels {
  return locale === "de" && addressForm === "formal"
    ? FORMAL_GERMAN_CONFIRMATION_LABELS
    : CONFIRMATION_LABELS[locale];
}

type TextRow = { readonly text: string };

/** Variables of the contract confirmation template. */
export type ContractConfirmationVariables = {
  readonly contractLines: readonly TextRow[];
  readonly consentParagraphs: readonly TextRow[];
  readonly consentGivenAt: string;
  readonly termsParagraphs: readonly TextRow[];
  readonly operatorEmail: string;
};

export type ContractConfirmationArgs = {
  readonly consent: CheckoutConsentRecordedPayload;
  /** The checkbox wording of the recorded consent version; absent when no known wording
   *  hashes to it, then the mail names the version instead of guessing a wording. */
  readonly consentCheckboxTexts?: ConsentCheckboxTexts;
  readonly timeZone: string;
  /** Translated plan name; falls back to the raw tier. */
  readonly tierLabel?: string;
  /** Translated purchased item for one-off payments; falls back to the generic label. */
  readonly itemLabel?: string;
  readonly consentGivenAtIso: string;
  readonly contractStartIso: string;
  readonly currentPeriodEndIso?: string;
  readonly vatNote: Readonly<Record<string, string>>;
  readonly operatorEmail: string;
  readonly termsContent: string;
};

function formatPrice(consent: CheckoutConsentRecordedPayload, locale: ConsentLocale): string {
  const labels = CONFIRMATION_LABELS[locale];
  if (consent.unitAmount === null || consent.currency === null) return "-";
  let amount: string;
  try {
    const format = new Intl.NumberFormat(locale, { style: "currency", currency: consent.currency });
    const fractionDigits = format.resolvedOptions().maximumFractionDigits ?? 2;
    amount = format.format(consent.unitAmount / 10 ** fractionDigits);
  } catch {
    // Currency codes come from the provider; an unknown one must not block the mail.
    amount = `${consent.unitAmount} ${consent.currency.toUpperCase()}`;
  }
  if (consent.interval === null) return `${amount} (${labels.oneOff})`;
  const unit = labels.intervals[consent.interval];
  const count = consent.intervalCount ?? 1;
  const intervalText =
    unit === undefined
      ? consent.interval
      : count === 1
        ? unit.one
        : `${labels.every} ${count} ${unit.many}`;
  return count === 1 ? `${amount} / ${intervalText}` : `${amount}, ${intervalText}`;
}

function formatDate(iso: string, locale: ConsentLocale, timeZone: string): string {
  let epochMilliseconds: number;
  try {
    epochMilliseconds = Temporal.Instant.from(iso).epochMilliseconds;
  } catch {
    return iso;
  }
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(epochMilliseconds);
}

// One richText row of inline HTML per Markdown block. The sanitizer shows a rejected
// row as escaped text, so author HTML, images and refused links stay plain text.
const ROW_END = "\n\n";

function isMailLinkHref(href: string): boolean {
  return isAllowedDocumentUrlHref(href) && !isDocumentPlaceholderHref(href);
}

const inlineHtmlMarkdown = new Marked({ gfm: false, breaks: false });
inlineHtmlMarkdown.use({
  renderer: {
    heading({ tokens }) {
      const headingHtml = this.parser.parseInline(tokens);
      return `<strong>${headingHtml}</strong>${ROW_END}`;
    },
    paragraph({ tokens }) {
      return `${this.parser.parseInline(tokens)}${ROW_END}`;
    },
    code: ({ text }) => `${escapeHtml(text)}${ROW_END}`,
    blockquote({ tokens }) {
      return this.parser.parse(tokens);
    },
    list({ items, ordered, start }) {
      const firstNumber = typeof start === "number" ? start : 1;
      return items
        .map((item, index) => {
          const marker = ordered ? `${firstNumber + index}. ` : "";
          return `${marker}${this.parser.parse(item.tokens)}`;
        })
        .join("");
    },
    hr: () => "",
    space: () => "",
    del({ tokens }) {
      return this.parser.parseInline(tokens);
    },
    br: () => " ",
    html: ({ text }) => escapeHtml(text),
    image: ({ text }) => escapeHtml(text),
    text(token) {
      // Only block-level text (a list item's own text) carries inline child tokens.
      return "tokens" in token && token.tokens
        ? `${this.parser.parseInline(token.tokens)}${ROW_END}`
        : escapeHtml(token.text);
    },
    link({ href, tokens }) {
      const labelHtml = this.parser.parseInline(tokens);
      if (isMailLinkHref(href)) return `<a href="${escapeHtmlAttr(href)}">${labelHtml}</a>`;
      return labelHtml === escapeHtml(href) ? labelHtml : `${labelHtml} (${escapeHtml(href)})`;
    },
  },
});

function termsParagraphsOf(markdown: string): readonly TextRow[] {
  return inlineHtmlMarkdown
    .parse(markdown, { async: false })
    .split(/\n\s*\n/)
    .map((row) => row.replace(/\s+/g, " ").trim())
    .filter((row) => row.length > 0)
    .map((text) => ({ text }));
}

export function contractConfirmationVariables(
  args: ContractConfirmationArgs,
): ContractConfirmationVariables {
  const locale = resolveConsentLocale(args.consent.locale);
  const labels = CONFIRMATION_LABELS[locale];
  const { consent, timeZone } = args;

  const subjectLine =
    consent.mode === "payment"
      ? `${labels.item}: ${args.itemLabel ?? labels.oneOffPayment}`
      : `${labels.plan}: ${args.tierLabel ?? consent.tier ?? labels.oneOffPayment}`;
  const vatNote = args.vatNote[locale] ?? args.vatNote[resolveConsentLocale()];

  return {
    contractLines: [
      subjectLine,
      `${labels.price}: ${formatPrice(consent, locale)}`,
      `${labels.contractStart}: ${formatDate(args.contractStartIso, locale, timeZone)}`,
      ...(args.currentPeriodEndIso !== undefined
        ? [`${labels.currentPeriodEnd}: ${formatDate(args.currentPeriodEndIso, locale, timeZone)}`]
        : []),
      ...(vatNote !== undefined ? [vatNote] : []),
    ].map((text) => ({ text })),
    consentParagraphs: (args.consentCheckboxTexts !== undefined
      ? [args.consentCheckboxTexts.earlyPerformance, args.consentCheckboxTexts.withdrawalLoss]
      : [`${labels.consentTextVersion}: ${consent.consentTextVersion}`]
    ).map((text) => ({ text })),
    consentGivenAt: formatDate(args.consentGivenAtIso, locale, timeZone),
    termsParagraphs: termsParagraphsOf(args.termsContent),
    operatorEmail: args.operatorEmail,
  };
}
