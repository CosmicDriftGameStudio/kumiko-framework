import {
  type FeatureRegistrar,
  QnTypes,
  qn,
  type TemplateVariables,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { hasMailTranslations, mailT } from "@cosmicdrift/kumiko-framework/i18n";
import {
  createMailLocaleTemplates,
  mailAccountLine,
  mailParagraph,
  notificationCategoryTextsEn,
} from "../shared/index.ts";
import "./admin-reset-mail-en.ts";
import { AUTH_MFA_FEATURE } from "./web/constants.ts";

const THREE_DAYS_MINUTES = 3 * 24 * 60;

const ADMIN_RESET_MAIL_NAME = "admin-reset";

export const AdminResetNotificationType = qn(
  AUTH_MFA_FEATURE,
  QnTypes.notify,
  ADMIN_RESET_MAIL_NAME,
);

const SUBJECT_KEY = "auth-mfa.mail.adminReset.subject";
export const ADMIN_RESET_UNKNOWN_ADMIN_KEY = "auth-mfa.mail.adminReset.unknownAdmin";

const SLOTS = { app: "{app}", admin: "{admin}", passkeys: "{passkeys}", when: "{when}" } as const;
const SUBJECT_SLOTS = { app: "{{app}}", admin: "{{admin}}" } as const;

const ADMIN_RESET_VARIABLES: TemplateVariables = {
  app: templateVariable.text({ required: true }),
  admin: templateVariable.text({ required: true }),
  // Sentence about the passkeys; empty when the person has none.
  passkeys: templateVariable.text({ required: false }),
  when: templateVariable.text(),
  accountEmail: templateVariable.text(),
};

export type PasskeysOutcome = "none" | "removed" | "kept";

export function adminResetPasskeysSentence(locale: string, outcome: PasskeysOutcome): string {
  if (outcome === "none") return "";
  return mailT(
    locale,
    outcome === "removed"
      ? "auth-mfa.mail.adminReset.passkeysRemoved"
      : "auth-mfa.mail.adminReset.passkeysKept",
  );
}

function body(locale: string): string {
  const sentence = (part: string) =>
    mailParagraph(
      mailT(locale, `auth-mfa.mail.adminReset.${part}`, SLOTS),
      part === "when" ? { showIf: "when" } : undefined,
    );
  return [
    sentence("intro"),
    mailAccountLine(locale),
    ...["when", "next", "notYou"].map(sentence),
  ].join("");
}

const mailLocaleTemplates = createMailLocaleTemplates({
  kinds: [ADMIN_RESET_MAIL_NAME],
  notificationTypes: { [ADMIN_RESET_MAIL_NAME]: AdminResetNotificationType },
  subjectKey: () => SUBJECT_KEY,
  bodyFor: (_kind, locale) => body(locale),
  subjectSlots: () => SUBJECT_SLOTS,
});

// The renderer has no locale fallback, so the sender picks a locale that has a template.
export function adminResetMailLocale(userLocale: string | null): string {
  const root = userLocale?.toLowerCase().split("-")[0];
  const preferred = root !== undefined && hasMailTranslations(root) ? root : "en";
  return mailLocaleTemplates.templateLocale(AdminResetNotificationType, preferred);
}

export function registerAdminResetMail(r: FeatureRegistrar): void {
  r.translations({ keys: notificationCategoryTextsEn(["account-access"]) });
  r.notification({
    name: "admin-reset",
    catalog: {
      kind: "security",
      category: "account-access",
      channels: { email: "on" },
      timeToLiveMinutes: THREE_DAYS_MINUTES,
    },
    variables: ADMIN_RESET_VARIABLES,
    localizedTemplate: mailLocaleTemplates.localizedTemplate(ADMIN_RESET_MAIL_NAME),
  });
}
