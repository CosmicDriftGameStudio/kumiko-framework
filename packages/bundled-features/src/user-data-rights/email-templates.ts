// Translations for the GDPR notification mails (the templates in
// mail-notifications.ts are built from them). English ships here; other
// languages register via @cosmicdrift/kumiko-locale-* (localeDe() /
// localeEs() call registerMailTranslations). Apps change wording and
// branding through template overrides or mailDefaults.

import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { ACCOUNT_MAIL_EN, formatMailWhen } from "../shared/index.ts";

export type GdprMailLocale = string;

export function normalizeGdprMailLocale(
  raw: string | null | undefined,
): GdprMailLocale | undefined {
  if (!raw) return undefined;
  const root = raw.toLowerCase().split("-")[0];
  return root && root.length > 0 ? root : undefined;
}

export const GDPR_MAIL_EN: Readonly<Record<string, string>> = {
  ...ACCOUNT_MAIL_EN,
  "gdpr.mail.account": "Account: {email}",
  "gdpr.mail.requestedAt": "Requested on {requestedAt}.",
  "gdpr.mail.notYou":
    "Not you? Then someone else has got into your account. Sign in and check your sign-in details and devices under Account & Security.",
  "gdpr.mail.exportReady.subject": "{app}: Your data export is ready",
  "gdpr.mail.exportReady.intro":
    "your requested data export for {app} is ready. Download it using the link below:",
  "gdpr.mail.exportReady.button": "Download data export",
  "gdpr.mail.exportReady.expiry": "The download link expires on {when}.",
  "gdpr.mail.exportFailed.subject": "{app}: Your data export failed",
  "gdpr.mail.exportFailed.intro":
    "your requested data export for {app} could not be created. Please request the export again.",
  "gdpr.mail.deletionRequested.subject": "{app}: Account deletion requested",
  "gdpr.mail.deletionRequested.intro":
    "we received your request to delete your {app} account. Your account and associated data will be permanently deleted on {when}.",
  "gdpr.mail.deletionRequested.cancel":
    "If you didn't request this, cancel the deletion with the button below before the deadline. Then check your sign-in details and devices under Account & Security.",
  "gdpr.mail.deletionRequested.cancelButton": "Cancel deletion",
  "gdpr.mail.deletionRequested.cancelSignIn":
    "If you didn't request this, sign in and cancel the deletion in your account settings before the deadline. Then check your sign-in details and devices under Account & Security.",
  "gdpr.mail.deletionExecuted.subject": "{app}: Your account has been deleted",
  "gdpr.mail.deletionExecuted.intro":
    "your {app} account and the associated personal data were deleted on {when}. This action is permanent.",
  "gdpr.mail.deletionExecuted.notYou": "Not you? Contact the operator of {app} right away.",
  "gdpr.mail.deletionVerification.subject": "{app}: Confirm your account deletion",
  "gdpr.mail.deletionVerification.intro":
    "we received a request to delete your {app} account. If it came from you, confirm it with the button below.",
  "gdpr.mail.deletionVerification.consequences":
    "After you confirm, you have at least {days} days to cancel. After that your account and its data are deleted for good.",
  "gdpr.mail.deletionVerification.button": "Confirm deletion",
  "gdpr.mail.deletionVerification.expiry": "The link expires on {when}.",
  "gdpr.mail.deletionVerification.ignore":
    "If you didn't request this, ignore this email. Your account stays as it is.",
};

registerMailTranslations("en", GDPR_MAIL_EN);

// The recipient's language and time zone; the zone name is always shown.
export function formatGdprMailTimestamp(
  iso: string,
  locale: string = "en",
  timeZone: string = "UTC",
): string {
  try {
    return formatMailWhen(Temporal.Instant.from(iso), locale, timeZone);
  } catch {
    return iso;
  }
}
