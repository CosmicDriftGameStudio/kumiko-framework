// Default bundles for the `profile` screen. userProfileClient() hangs this
// in the LocaleProvider as a fallback bundle — apps override individual keys
// via `userProfileClient({ translations })`.
// `auth.errors.invalidCredentials` + `user.errors.emailAlreadyExists` are
// duplicated here so the screen stays fully translated even without those
// features' own bundles.

import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";

export const defaultTranslations: TranslationsByLocale = {
  en: {
    "screen:profile.title": "Profile",
    "profile.screen.profile.subtitle":
      "Change your password or email, or request account deletion.",
    "profile.screen.profile.subtitleWithoutDeletion": "Change your password or email.",

    "profile.email.title": "Email address",
    "profile.email.nativeHint": "You change your email address on the web.",
    "profile.email.current": "Current email",
    "profile.email.new": "New email",
    "profile.email.submit": "Change email",
    "profile.email.success":
      "We sent an email to the new address. Click the link in it, then the new address applies.",

    "profile.password.title": "Password",
    "profile.password.nativeHint": "You change your password under Account or on the web.",
    "profile.password.old": "Current password",
    "profile.password.new": "New password",
    "profile.password.none":
      "No password yet? Sign out and choose “Forgot password” on the sign-in page.",
    "profile.password.submit": "Change password",
    "profile.email.rule": "We send a link to the new address. It applies as soon as you open it.",
    "profile.password.rule": "At least 8 characters.",
    "profile.password.success": "Password changed.",

    "profile.danger.title": "Delete account",
    "profile.danger.explainer":
      "Your account will be permanently deleted after a grace period. Until then you can cancel the deletion at any time.",
    "profile.danger.delete": "Delete account",
    "profile.danger.dialogDescription":
      "After the grace period your data will be permanently deleted. Until then you can cancel.",
    "profile.danger.gracePeriodEnd": "Deletion date",
    "profile.danger.cancelDeletion": "Cancel deletion",

    "profile.mfa.open": "Manage two-step verification",

    "profile.errors.generic": "Something went wrong.",
    "profile.errors.emailUnchanged": "That is already your email address.",
    "profile.errors.emailChangeUnavailable": "The email address cannot be changed here.",
    "user.errors.emailAlreadyExists": "This email address is already in use.",
    "auth.errors.invalidCredentials": "Invalid email or password.",
  },
};
