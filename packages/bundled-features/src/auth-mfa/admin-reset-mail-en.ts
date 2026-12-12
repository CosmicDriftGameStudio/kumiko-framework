// English defaults of the two-step reset mail; other languages register through
// @cosmicdrift/kumiko-locale-*.
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";

export const ADMIN_RESET_MAIL_EN: Readonly<Record<string, string>> = {
  "auth-mfa.mail.adminReset.subject": "{app}: Two-step verification was reset",
  "auth-mfa.mail.adminReset.unknownAdmin": "An administrator",
  "auth-mfa.mail.adminReset.intro":
    "{admin} reset the two-step verification of your {app} account. Any passkeys on your account were removed too.",
  "auth-mfa.mail.adminReset.next":
    "All your sessions and access tokens in this organization were signed out; if you had passkeys, you were signed out of your other organizations too. Sign in with your password and set up two-step verification and your passkeys again in your account settings.",
  "auth-mfa.mail.adminReset.notYou":
    "If you did not expect this, contact the administrators of your organization right away.",
};

registerMailTranslations("en", ADMIN_RESET_MAIL_EN);
