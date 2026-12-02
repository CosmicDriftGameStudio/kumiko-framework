// English defaults of the two-factor reset mail; other languages register through
// @cosmicdrift/kumiko-locale-*.
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";

export const ADMIN_RESET_MAIL_EN: Readonly<Record<string, string>> = {
  "auth-mfa.mail.adminReset.subject": "{app}: Two-factor authentication was reset",
  "auth-mfa.mail.adminReset.unknownAdmin": "An administrator",
  "auth-mfa.mail.adminReset.intro":
    "{admin} reset the two-factor authentication of your {app} account.",
  "auth-mfa.mail.adminReset.next":
    "All your sessions and access tokens in this organization were signed out. Sign in with your password and set up two-factor authentication again in your account settings.",
  "auth-mfa.mail.adminReset.notYou":
    "If you did not expect this, contact the administrators of your organization right away.",
};

registerMailTranslations("en", ADMIN_RESET_MAIL_EN);
