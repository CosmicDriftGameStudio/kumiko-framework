// English defaults of the two-step reset mail; other languages register through
// @cosmicdrift/kumiko-locale-*.
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";

export const ADMIN_RESET_MAIL_EN: Readonly<Record<string, string>> = {
  "auth-mfa.mail.adminReset.subject": "{app}: Two-step verification was reset",
  "auth-mfa.mail.adminReset.unknownAdmin": "An administrator",
  "auth-mfa.mail.adminReset.intro":
    "{admin} reset the two-step verification of your {app} account.",
  "auth-mfa.mail.adminReset.when": "Reset on {when}.",
  "auth-mfa.mail.adminReset.next":
    "All your sessions and access tokens in this organization were signed out. Sign in and set up two-step verification again in your account settings. {passkeys}",
  "auth-mfa.mail.adminReset.passkeysRemoved":
    "Your passkeys were removed and you were signed out of all your organizations. Set them up again in your account settings.",
  "auth-mfa.mail.adminReset.passkeysKept":
    "Your passkeys remain because you belong to other organizations. If you lost a device, remove its passkey yourself under Account & Security.",
  "auth-mfa.mail.adminReset.notYou":
    "If you did not expect this, contact the administrators of your organization right away.",
};

registerMailTranslations("en", ADMIN_RESET_MAIL_EN);
