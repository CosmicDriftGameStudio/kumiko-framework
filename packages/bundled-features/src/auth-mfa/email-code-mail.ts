// The mail that carries an e-mail factor code (enroll, sign-in challenge, disable).
// Registered by auth-mfa itself, only when the "email" factor is configured.

import { type HandlerContext, QnTypes, qn } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { mailT, registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import {
  buildLoginCodeMailBody,
  createMailLocaleTemplates,
  EMAIL_LOGIN_CODE_TTL_SECONDS,
  groupMailCode,
  resolveHandlerMailLocale,
} from "../shared/index.ts";
import { AUTH_MFA_FEATURE } from "./web/constants.ts";

export const MFA_EMAIL_SETUP_CODE_NOTIFICATION_NAME = "mfa-email-setup-code";
export const MFA_EMAIL_SETUP_CODE_NOTIFICATION_TYPE = qn(
  AUTH_MFA_FEATURE,
  QnTypes.notify,
  MFA_EMAIL_SETUP_CODE_NOTIFICATION_NAME,
);

export const MFA_EMAIL_CODE_NOTIFICATION_NAME = "mfa-email-code";
export const MFA_EMAIL_CODE_NOTIFICATION_TYPE = qn(
  AUTH_MFA_FEATURE,
  QnTypes.notify,
  MFA_EMAIL_CODE_NOTIFICATION_NAME,
);

export const MFA_EMAIL_DISABLE_CODE_NOTIFICATION_NAME = "mfa-email-disable-code";
export const MFA_EMAIL_DISABLE_CODE_NOTIFICATION_TYPE = qn(
  AUTH_MFA_FEATURE,
  QnTypes.notify,
  MFA_EMAIL_DISABLE_CODE_NOTIFICATION_NAME,
);

const SUBJECT_KEY = "auth.mfa.mail.code.subject";
const TITLE_KEY = "auth.mfa.mail.code.title";

// Enrolment and turn-off mails say what the code is for; sign-in keeps the generic text.
const PURPOSE_KEYS = {
  setupCode: "auth.mfa.mail.setupCode",
  disableCode: "auth.mfa.mail.disableCode",
} as const;

export const MFA_EMAIL_CODE_MAIL_EN: Readonly<Record<string, string>> = {
  "auth.mfa.mail.code.subject": "{code} is your security code",
  "auth.mfa.mail.code.title": "Your security code",
  "auth.mfa.mail.code.intro": "Your security code for signing in to {app}:",
  "auth.mfa.mail.code.expiry": "The code is valid for {validFor} and can be used once.",
  "auth.mfa.mail.code.ignore": "Not you? Then change your password.",
  "auth.mfa.mail.code.footer":
    "You are getting this e-mail because a code for two-step verification was requested for this address.",
  "auth.mfa.mail.setupCode.subject": "{code} is your code for setting up two-step verification",
  "auth.mfa.mail.setupCode.title": "Set up two-step verification",
  "auth.mfa.mail.setupCode.intro": "Use this code to set up two-step verification for {app}:",
  "auth.mfa.mail.disableCode.subject": "{code} is your code for turning off two-step verification",
  "auth.mfa.mail.disableCode.title": "Turn off two-step verification",
  "auth.mfa.mail.disableCode.intro": "Use this code to turn off two-step verification for {app}:",
};
registerMailTranslations("en", MFA_EMAIL_CODE_MAIL_EN);

type MfaCodeMailKind = "emailCode" | keyof typeof PURPOSE_KEYS;

const templates = createMailLocaleTemplates<MfaCodeMailKind>({
  kinds: ["emailCode", "setupCode", "disableCode"],
  notificationTypes: {
    emailCode: MFA_EMAIL_CODE_NOTIFICATION_TYPE,
    setupCode: MFA_EMAIL_SETUP_CODE_NOTIFICATION_TYPE,
    disableCode: MFA_EMAIL_DISABLE_CODE_NOTIFICATION_TYPE,
  },
  subjectKey: (kind) => (kind === "emailCode" ? SUBJECT_KEY : `${PURPOSE_KEYS[kind]}.subject`),
  footerNoteKey: () => "auth.mfa.mail.code.footer",
  subjectSlots: () => ({ code: "{{code}}" }),
  bodyFor: (kind, locale) =>
    buildLoginCodeMailBody({
      title: mailT(locale, kind === "emailCode" ? TITLE_KEY : `${PURPOSE_KEYS[kind]}.title`),
      groupedCode: true,
      intro: mailT(
        locale,
        kind === "emailCode" ? "auth.mfa.mail.code.intro" : `${PURPOSE_KEYS[kind]}.intro`,
        { app: "{appName}" },
      ),
      expiry: mailT(locale, "auth.mfa.mail.code.expiry", { validFor: "{validFor}" }),
      ignore: mailT(locale, "auth.mfa.mail.code.ignore"),
    }),
});

export const MFA_EMAIL_NOTIFICATIONS = [
  { name: MFA_EMAIL_CODE_NOTIFICATION_NAME, template: templates.localizedTemplate("emailCode") },
  {
    name: MFA_EMAIL_SETUP_CODE_NOTIFICATION_NAME,
    template: templates.localizedTemplate("setupCode"),
  },
  {
    name: MFA_EMAIL_DISABLE_CODE_NOTIFICATION_NAME,
    template: templates.localizedTemplate("disableCode"),
  },
] as const;

function formatValidFor(locale: string): string {
  const minutes = EMAIL_LOGIN_CODE_TTL_SECONDS / 60;
  const options: Intl.NumberFormatOptions = { style: "unit", unit: "minute", unitDisplay: "long" };
  try {
    return new Intl.NumberFormat(locale, options).format(minutes);
  } catch {
    return new Intl.NumberFormat("en", options).format(minutes);
  }
}

export async function sendMfaEmailCode(
  ctx: Pick<HandlerContext, "notify" | "locale">,
  params: {
    readonly email: string;
    readonly code: string;
    readonly appName: string;
    readonly userLocale?: string | null;
    // Enrolment mails say what the code is for; sign-in and turn-off keep the generic text.
    readonly purpose?: "setup" | "disable";
  },
): Promise<void> {
  if (!ctx.notify) {
    throw new InternalError({
      message: "auth-mfa e-mail factor: ctx.notify unavailable — mount the delivery feature",
    });
  }
  const requested = resolveHandlerMailLocale(ctx, params.userLocale ?? undefined) ?? "en";
  const notificationType = {
    setup: MFA_EMAIL_SETUP_CODE_NOTIFICATION_TYPE,
    disable: MFA_EMAIL_DISABLE_CODE_NOTIFICATION_TYPE,
    signIn: MFA_EMAIL_CODE_NOTIFICATION_TYPE,
  }[params.purpose ?? "signIn"];
  const locale = templates.templateLocale(notificationType, requested);
  await ctx.notify(notificationType, {
    route: { email: params.email },
    data: {
      code: params.code,
      appName: params.appName,
      codeGrouped: groupMailCode(params.code),
      validFor: formatValidFor(locale),
    },
    locale,
    priority: "critical",
  });
}
