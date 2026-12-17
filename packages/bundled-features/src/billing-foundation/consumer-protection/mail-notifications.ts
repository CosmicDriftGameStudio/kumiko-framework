import {
  type FeatureRegistrar,
  type NotificationLocalizedTemplate,
  type TemplateVariables,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  mailHeading,
  mailParagraph,
  mailParagraphWithLink,
  mailRepeatedRows,
  notificationCategoryTextsEn,
} from "../../shared/index.ts";
import type { ConsumerAddressForm } from "./address-form.ts";
import { confirmationLabels } from "./confirmation-mail.ts";
import { CONSENT_LOCALES, type ConsentLocale } from "./consent-text.ts";
import { TERMINATION_TEXTS, terminationTexts } from "./termination-texts.ts";

const ONE_WEEK_MINUTES = 7 * 24 * 60;

// Slot syntax for the translated texts: `{name}` becomes a template variable.
const OPERATOR_EMAIL_SLOT = "{operatorEmail}";

const textRows = (): TemplateVariables[string] =>
  templateVariable.list({ text: templateVariable.text({ required: true }) }, { required: true });

export const TERMINATION_RECEIPT_VARIABLES: TemplateVariables = {
  subject: templateVariable.text({ required: true }),
  receivedAt: templateVariable.text({ required: true }),
  requestId: templateVariable.text({ required: true }),
  details: textRows(),
  operatorEmail: templateVariable.text({ required: true }),
  revokeUrl: templateVariable.link(),
};

export const OPERATOR_NOTICE_VARIABLES: TemplateVariables = {
  subject: templateVariable.text({ required: true }),
  lines: textRows(),
  operatorEmail: templateVariable.text({ required: true }),
};

export const CONTRACT_CONFIRMATION_VARIABLES: TemplateVariables = {
  contractLines: textRows(),
  consentParagraphs: textRows(),
  consentGivenAt: templateVariable.text({ required: true }),
  termsParagraphs: templateVariable.list(
    { text: templateVariable.richText({ required: true }) },
    { required: true },
  ),
  operatorEmail: templateVariable.text({ required: true }),
};

function perLocale(
  build: (locale: ConsentLocale) => { body: string; subject: string },
): NotificationLocalizedTemplate {
  return Object.fromEntries(
    CONSENT_LOCALES.map((locale) => {
      const { body, subject } = build(locale);
      return [locale, { body, meta: { subject, category: "transactional" as const } }];
    }),
  );
}

export function terminationReceiptTemplate(
  addressForm?: ConsumerAddressForm,
): NotificationLocalizedTemplate {
  return perLocale((locale) => {
    const texts = terminationTexts(locale, addressForm);
    return {
      subject: "{{subject}}",
      body: [
        mailParagraph(texts.receiptGreeting),
        mailParagraph(texts.receiptIntro),
        mailParagraph(`${texts.receivedAt}: {receivedAt}`),
        mailParagraph(`${texts.requestId}: {requestId}`),
        mailRepeatedRows("details", "text"),
        mailParagraph(texts.receiptNextSteps),
        mailParagraph(texts.receiptRevoke(OPERATOR_EMAIL_SLOT)),
        mailParagraphWithLink(texts.receiptNotMe, texts.receiptNotMeLink, "revokeUrl", {
          showIf: "revokeUrl",
        }),
        mailParagraph(`${texts.contact} {operatorEmail}`),
      ].join(""),
    };
  });
}

export function operatorNoticeTemplate(): NotificationLocalizedTemplate {
  return perLocale((locale) => ({
    subject: "{{subject}}",
    body: [
      mailParagraph(TERMINATION_TEXTS[locale].operatorIntro),
      mailRepeatedRows("lines", "text"),
      mailParagraph("{operatorEmail}"),
    ].join(""),
  }));
}

export function contractConfirmationTemplate(
  addressForm?: ConsumerAddressForm,
): NotificationLocalizedTemplate {
  return perLocale((locale) => {
    const labels = confirmationLabels(locale, addressForm);
    return {
      subject: labels.subject,
      body: [
        mailParagraph(labels.intro),
        mailRepeatedRows("contractLines", "text"),
        mailHeading(labels.consentHeading),
        mailRepeatedRows("consentParagraphs", "text"),
        mailParagraph(`${labels.consentGivenAt}: {consentGivenAt}`),
        mailHeading(labels.termsHeading),
        mailRepeatedRows("termsParagraphs", "text"),
        mailParagraph(`${labels.contact} {operatorEmail}`),
      ].join(""),
    };
  });
}

// The registered notification names are the tail of the QN types in constants.ts.
export function registerConsumerProtectionMails(
  r: FeatureRegistrar,
  addressForm?: ConsumerAddressForm,
): void {
  r.translations({ keys: notificationCategoryTextsEn(["contract"]) });
  r.notification({
    name: "contract-confirmation",
    catalog: {
      kind: "security",
      category: "contract",
      channels: { email: "on" },
      timeToLiveMinutes: ONE_WEEK_MINUTES,
    },
    variables: CONTRACT_CONFIRMATION_VARIABLES,
    localizedTemplate: () => contractConfirmationTemplate(addressForm),
  });
  r.notification({
    name: "contract-termination-receipt",
    catalog: {
      kind: "security",
      category: "contract",
      channels: { email: "on" },
      timeToLiveMinutes: ONE_WEEK_MINUTES,
    },
    variables: TERMINATION_RECEIPT_VARIABLES,
    localizedTemplate: () => terminationReceiptTemplate(addressForm),
  });
  r.notification({
    name: "contract-termination-operator-notice",
    catalog: {
      kind: "security",
      category: "contract",
      channels: { email: "on" },
      timeToLiveMinutes: ONE_WEEK_MINUTES,
    },
    variables: OPERATOR_NOTICE_VARIABLES,
    localizedTemplate: operatorNoticeTemplate,
  });
}
