// Translations for the GDPR notification mails (the templates in
// mail-notifications.ts are built from them). English ships here; other
// languages register via @cosmicdrift/kumiko-locale-* (localeDe() /
// localeEs() call registerMailTranslations). Apps change wording and
// branding through template overrides or mailDefaults.

import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { ACCOUNT_MAIL_EN } from "../shared/account-mail-strings.ts";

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
  "gdpr.mail.exportReady.subject": "{app} — Your data export is ready",
  "gdpr.mail.exportReady.intro":
    "your requested data export for {app} is ready. Download it using the link below:",
  "gdpr.mail.exportReady.button": "Download data export",
  "gdpr.mail.exportReady.expiry": "The download link expires on {when}.",
  "gdpr.mail.exportFailed.subject": "{app} — Your data export failed",
  "gdpr.mail.exportFailed.intro":
    "your requested data export for {app} could not be created. Please request the export again.",
  "gdpr.mail.deletionRequested.subject": "{app} — Account deletion requested",
  "gdpr.mail.deletionRequested.intro":
    "we received your request to delete your {app} account. Your account and associated data will be permanently deleted on {when}.",
  "gdpr.mail.deletionRequested.cancel":
    "If you didn't request this, cancel the deletion with the button below before the deadline.",
  "gdpr.mail.deletionRequested.cancelButton": "Cancel deletion",
  "gdpr.mail.deletionRequested.cancelSignIn":
    "If you didn't request this, sign in and cancel the deletion in your account settings before the deadline.",
  "gdpr.mail.deletionExecuted.subject": "{app} — Your account has been deleted",
  "gdpr.mail.deletionExecuted.intro":
    "your {app} account and the associated personal data were deleted on {when}. This action is permanent.",
  "gdpr.mail.deletionVerification.subject": "{app} — Confirm your account deletion",
  "gdpr.mail.deletionVerification.intro":
    "we received a request to delete your {app} account. If it came from you, confirm it with the button below.",
  "gdpr.mail.deletionVerification.button": "Confirm deletion",
  "gdpr.mail.deletionVerification.expiry": "The link expires on {when}.",
  "gdpr.mail.deletionVerification.ignore":
    "If you didn't request this, ignore this email. Your account stays as it is.",
};

registerMailTranslations("en", GDPR_MAIL_EN);

export function formatGdprMailTimestamp(iso: string): string {
  try {
    const z = Temporal.Instant.from(iso).toZonedDateTimeISO("UTC");
    return `${z.year}-${pad2(z.month)}-${pad2(z.day)} ${pad2(z.hour)}:${pad2(z.minute)} UTC`;
  } catch {
    return iso;
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}
