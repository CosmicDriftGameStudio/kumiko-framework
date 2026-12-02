// The mail that carries an e-mail factor code (enroll, sign-in challenge, disable).
// Registered by auth-mfa itself, only when the "email" factor is configured.

import { type HandlerContext, QnTypes, qn } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { mailT, registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import {
  buildLoginCodeMailBody,
  createMailLocaleTemplates,
  EMAIL_LOGIN_CODE_TTL_SECONDS,
  resolveHandlerMailLocale,
} from "../shared/index.ts";
import { AUTH_MFA_FEATURE } from "./web/constants.ts";

export const MFA_EMAIL_CODE_NOTIFICATION_NAME = "mfa-email-code";
export const MFA_EMAIL_CODE_NOTIFICATION_TYPE = qn(
  AUTH_MFA_FEATURE,
  QnTypes.notify,
  MFA_EMAIL_CODE_NOTIFICATION_NAME,
);

const SUBJECT_KEY = "auth.mfa.mail.code.subject";

export const MFA_EMAIL_CODE_MAIL_EN: Readonly<Record<string, string>> = {
  [SUBJECT_KEY]: "Your verification code",
  "auth.mfa.mail.code.intro": "Use this code to confirm it is you:",
  "auth.mfa.mail.code.expiry": "The code is valid for {validFor} and can be used once.",
  "auth.mfa.mail.code.ignore":
    "If you did not try to sign in or change your security settings, ignore this email and consider changing your password.",
};
registerMailTranslations("en", MFA_EMAIL_CODE_MAIL_EN);

const templates = createMailLocaleTemplates({
  kinds: ["emailCode"],
  notificationTypes: { emailCode: MFA_EMAIL_CODE_NOTIFICATION_TYPE },
  subjectKey: () => SUBJECT_KEY,
  subjectSlots: () => ({}),
  bodyFor: (_kind, locale) =>
    buildLoginCodeMailBody({
      title: mailT(locale, SUBJECT_KEY),
      intro: mailT(locale, "auth.mfa.mail.code.intro"),
      expiry: mailT(locale, "auth.mfa.mail.code.expiry", { validFor: "{validFor}" }),
      ignore: mailT(locale, "auth.mfa.mail.code.ignore"),
    }),
});

export const mfaEmailCodeLocalizedTemplate = templates.localizedTemplate("emailCode");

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
  params: { readonly email: string; readonly code: string; readonly userLocale?: string | null },
): Promise<void> {
  if (!ctx.notify) {
    throw new InternalError({
      message: "auth-mfa e-mail factor: ctx.notify unavailable — mount the delivery feature",
    });
  }
  const requested = resolveHandlerMailLocale(ctx, params.userLocale ?? undefined) ?? "en";
  const locale = templates.templateLocale(MFA_EMAIL_CODE_NOTIFICATION_TYPE, requested);
  await ctx.notify(MFA_EMAIL_CODE_NOTIFICATION_TYPE, {
    route: { email: params.email },
    data: { code: params.code, validFor: formatValidFor(locale) },
    locale,
    priority: "critical",
  });
}
