import {
  type FeatureRegistrar,
  QnTypes,
  qn,
  type TemplateVariables,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { mailT } from "@cosmicdrift/kumiko-framework/i18n";
import { escapeHtml } from "@cosmicdrift/kumiko-renderer/headless";
import { createMailLocaleTemplates, mailParagraph } from "../shared/index.ts";
import { MIN_DELETION_GRACE_DAYS } from "./deletion-token.ts";
import { USER_DATA_RIGHTS_FEATURE } from "./web/constants.ts";

const ALL_GDPR_MAIL_KINDS = [
  "exportReady",
  "exportFailed",
  "deletionRequested",
  "deletionExecuted",
  "deletionVerification",
] as const;

const ONE_WEEK_MINUTES = 7 * 24 * 60;
const VERIFICATION_LINK_MINUTES = 60;

export type GdprMailKind = (typeof ALL_GDPR_MAIL_KINDS)[number];

export const GDPR_MAIL_KINDS: Readonly<
  Record<GdprMailKind, { readonly name: string; readonly translationKey: string }>
> = {
  exportReady: { name: "export-ready", translationKey: "exportReady" },
  exportFailed: { name: "export-failed", translationKey: "exportFailed" },
  deletionRequested: { name: "deletion-requested", translationKey: "deletionRequested" },
  deletionExecuted: { name: "deletion-executed", translationKey: "deletionExecuted" },
  deletionVerification: { name: "deletion-verification", translationKey: "deletionVerification" },
};

export const GdprMailNotificationTypes: Readonly<Record<GdprMailKind, string>> = {
  exportReady: gdprMailType("exportReady"),
  exportFailed: gdprMailType("exportFailed"),
  deletionRequested: gdprMailType("deletionRequested"),
  deletionExecuted: gdprMailType("deletionExecuted"),
  deletionVerification: gdprMailType("deletionVerification"),
};

function gdprMailType(kind: GdprMailKind): string {
  return qn(USER_DATA_RIGHTS_FEATURE, QnTypes.notify, GDPR_MAIL_KINDS[kind].name);
}

function subjectKey(kind: GdprMailKind): string {
  return `gdpr.mail.${GDPR_MAIL_KINDS[kind].translationKey}.subject`;
}

const mailLocaleTemplates = createMailLocaleTemplates({
  kinds: ALL_GDPR_MAIL_KINDS,
  notificationTypes: GdprMailNotificationTypes,
  subjectKey,
  bodyFor: (kind, locale) => mailBody(kind, locale),
});

export const gdprMailTemplateLocale = mailLocaleTemplates.templateLocale;

const appName = () => templateVariable.text({ required: true });

export const GDPR_MAIL_VARIABLES: Readonly<Record<GdprMailKind, TemplateVariables>> = {
  exportReady: {
    appName: appName(),
    actionUrl: templateVariable.link({ required: true }),
    validUntil: templateVariable.text({ required: true }),
    accountEmail: templateVariable.text(),
    requestedAt: templateVariable.text(),
  },
  exportFailed: {
    appName: appName(),
    accountEmail: templateVariable.text(),
    requestedAt: templateVariable.text(),
  },
  deletionRequested: {
    appName: appName(),
    deletionDate: templateVariable.text({ required: true }),
    cancelUrl: templateVariable.link({ required: false }),
    // Set when there is no cancelUrl; shows the sign-in instruction instead.
    signInToCancel: templateVariable.text({ required: false }),
    accountEmail: templateVariable.text(),
    requestedAt: templateVariable.text(),
  },
  deletionExecuted: {
    appName: appName(),
    executedAt: templateVariable.text({ required: true }),
    accountEmail: templateVariable.text(),
  },
  deletionVerification: {
    appName: appName(),
    actionUrl: templateVariable.link({ required: true }),
    validUntil: templateVariable.text({ required: true }),
    accountEmail: templateVariable.text(),
  },
};

// Translation placeholder -> template variable per kind.
const PLACEHOLDER_SLOTS: Readonly<Record<GdprMailKind, Readonly<Record<string, string>>>> = {
  exportReady: { app: "{appName}", when: "{validUntil}" },
  exportFailed: { app: "{appName}" },
  deletionRequested: { app: "{appName}", when: "{deletionDate}" },
  deletionExecuted: { app: "{appName}", when: "{executedAt}" },
  deletionVerification: { app: "{appName}", when: "{validUntil}" },
};

function paragraph(kind: GdprMailKind, locale: string, part: string): string {
  const { translationKey } = GDPR_MAIL_KINDS[kind];
  return mailParagraph(
    mailT(locale, `gdpr.mail.${translationKey}.${part}`, PLACEHOLDER_SLOTS[kind]),
  );
}

function accountLine(locale: string): string {
  return mailParagraph(mailT(locale, "gdpr.mail.account", { email: "{accountEmail}" }), {
    showIf: "accountEmail",
  });
}

function requestedLine(locale: string): string {
  return mailParagraph(mailT(locale, "gdpr.mail.requestedAt", { requestedAt: "{requestedAt}" }), {
    showIf: "requestedAt",
  });
}

function notYou(locale: string): string {
  return mailParagraph(mailT(locale, "gdpr.mail.notYou"));
}

function greeting(locale: string): string {
  return mailParagraph(mailT(locale, "gdpr.mail.greeting"));
}

function mailBody(kind: GdprMailKind, locale: string): string {
  switch (kind) {
    case "exportReady":
      return [
        greeting(locale),
        accountLine(locale),
        paragraph(kind, locale, "intro"),
        `<p><a data-button href="{{actionUrl}}">${escapeHtml(mailT(locale, "gdpr.mail.exportReady.button"))}</a></p>`,
        requestedLine(locale),
        paragraph(kind, locale, "expiry"),
        notYou(locale),
      ].join("");
    case "exportFailed":
      return [
        greeting(locale),
        accountLine(locale),
        paragraph(kind, locale, "intro"),
        requestedLine(locale),
        notYou(locale),
      ].join("");
    case "deletionRequested":
      return [
        greeting(locale),
        accountLine(locale),
        paragraph(kind, locale, "intro"),
        requestedLine(locale),
        mailParagraph(mailT(locale, "gdpr.mail.deletionRequested.cancel"), { showIf: "cancelUrl" }),
        `<p data-if="cancelUrl"><a data-button href="{{cancelUrl}}">${escapeHtml(mailT(locale, "gdpr.mail.deletionRequested.cancelButton"))}</a></p>`,
        mailParagraph(mailT(locale, "gdpr.mail.deletionRequested.cancelSignIn"), {
          showIf: "signInToCancel",
        }),
      ].join("");
    case "deletionExecuted":
      return [
        greeting(locale),
        accountLine(locale),
        paragraph(kind, locale, "intro"),
        paragraph(kind, locale, "notYou"),
      ].join("");
    case "deletionVerification":
      return [
        greeting(locale),
        accountLine(locale),
        paragraph(kind, locale, "intro"),
        mailParagraph(
          mailT(locale, "gdpr.mail.deletionVerification.consequences", {
            days: String(MIN_DELETION_GRACE_DAYS),
          }),
        ),
        `<p><a data-button href="{{actionUrl}}">${escapeHtml(mailT(locale, "gdpr.mail.deletionVerification.button"))}</a></p>`,
        paragraph(kind, locale, "expiry"),
        paragraph(kind, locale, "ignore"),
      ].join("");
  }
}

export const gdprMailLocalizedTemplate = mailLocaleTemplates.localizedTemplate;

export function registerGdprMails(r: FeatureRegistrar): void {
  for (const kind of ALL_GDPR_MAIL_KINDS) {
    r.notification({
      name: GDPR_MAIL_KINDS[kind].name,
      catalog: {
        kind: "security",
        category: "contract",
        channels: { email: "on" },
        timeToLiveMinutes:
          kind === "deletionVerification" ? VERIFICATION_LINK_MINUTES : ONE_WEEK_MINUTES,
      },
      variables: GDPR_MAIL_VARIABLES[kind],
      localizedTemplate: gdprMailLocalizedTemplate(kind),
    });
  }
}
