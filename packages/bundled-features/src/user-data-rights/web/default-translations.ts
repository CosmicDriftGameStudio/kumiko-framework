// Default bundle for the apex deletion screens. Apps attach it as a fallback
// bundle in the LocaleProvider (createPublicSurface clientFeatures or directly)
// and may override single keys. Keys: `userDataRights.deletion.<step>.<slug>`.

import {
  mergeTranslations,
  type TranslationsByLocale,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import { USER_DATA_RIGHTS_I18N } from "./i18n.ts";

const apexTranslations: TranslationsByLocale = {
  en: {
    "userDataRights.deletion.request.title": "Delete your account",
    "userDataRights.deletion.request.intro":
      "You get a link by email. There you see what happens and confirm. Nothing happens before that.",
    "userDataRights.deletion.request.email": "Email",
    "userDataRights.deletion.request.submit": "Send link by email",
    "userDataRights.deletion.request.submitting": "…",
    "userDataRights.deletion.request.successTitle": "Email sent",
    "userDataRights.deletion.request.successBody":
      "If the email exists in our system, a message with a confirmation link is on its way. Please check your inbox.",
    "userDataRights.deletion.request.error": "Something went wrong. Please try again.",
    "userDataRights.deletion.cancel.error": "Something went wrong. Please try again.",
    "userDataRights.deletion.cancel.intro":
      "Cancelling stops the pending deletion and your account stays active.",
    "userDataRights.deletion.cancel.invalidToken":
      "The link is invalid or expired, or the deletion was already cancelled.",
    "userDataRights.deletion.cancel.missingToken":
      "No token found in the link. Please open the link from the email again.",
    "userDataRights.deletion.cancel.submit": "Cancel deletion",
    "userDataRights.deletion.cancel.submitting": "…",
    "userDataRights.deletion.cancel.successBody":
      "Your account stays active. You can sign in again.",
    "userDataRights.deletion.cancel.successTitle": "Deletion cancelled",
    "userDataRights.deletion.cancel.title": "Cancel account deletion",
    "userDataRights.deletion.consequences.dateIfToday":
      "If you confirm today, your account is deleted on {date}. Until then you can cancel.",
    "userDataRights.deletion.consequences.afterGrace":
      "Your account is deleted after a grace period. Until then you can cancel.",
    "userDataRights.deletion.consequences.whenTitle": "When",
    "userDataRights.deletion.consequences.removedTitle": "This is deleted",
    "userDataRights.deletion.consequences.removedAccount": "Your name, email address and password",
    "userDataRights.deletion.consequences.removedSignIn": "Your sign-in on all your devices",
    "userDataRights.deletion.consequences.removedContent": "Content that only ever belonged to you",
    "userDataRights.deletion.consequences.keptTitle": "This stays",
    "userDataRights.deletion.consequences.keptShared":
      "What you share with others, such as a team and its content",
    "userDataRights.deletion.consequences.keptSubscription":
      "A paid subscription is not cancelled by this. Cancel it first.",
    "userDataRights.deletion.consequences.secondMail":
      "After you confirm, a second email tells you how to cancel.",
    "userDataRights.deletion.consequences.export":
      "Want to keep something? Before you confirm, sign in and request a copy of your data.",
    "userDataRights.deletion.consequences.keep": "Keep account",
    "userDataRights.deletion.consequences.kept": "Nothing was deleted. Your account stays.",
    "userDataRights.deletion.confirm.deletionDate": "Deletion date: {date}",
    "userDataRights.deletion.confirm.title": "Really delete your account?",
    "userDataRights.deletion.confirm.intro": "Please read what happens before you confirm.",
    "userDataRights.deletion.confirm.submit": "Delete account",
    "userDataRights.deletion.confirm.submitting": "…",
    "userDataRights.deletion.confirm.successTitle": "Deletion scheduled",
    "userDataRights.deletion.confirm.successBody":
      "Your account will be deleted after the grace period. Until then you can cancel the deletion: the email we just sent you tells you how.",
    "userDataRights.deletion.confirm.invalidToken":
      "The link is invalid or expired. Please request a new one.",
    "userDataRights.deletion.confirm.missingToken":
      "No token found in the link. Please open the link from the email again.",
    "userDataRights.deletion.confirm.error": "Something went wrong. Please try again.",

    "userDataRights.privacyCenter.errors.generic": "Something went wrong. Please try again.",
    "userDataRights.privacyCenter.field.status": "Account status",
    "userDataRights.privacyCenter.field.gracePeriodEnd": "Scheduled deletion date",
    "userDataRights.privacyCenter.field.status.option.active": "Active",
    "userDataRights.privacyCenter.field.status.option.restricted": "Frozen",
    "userDataRights.privacyCenter.field.status.option.deletionRequested": "Deletion requested",
    "userDataRights.privacyCenter.field.status.option.deleted": "Deleted",

    "userDataRights.privacyCenter.export.title": "Take your data",
    "userDataRights.privacyCenter.export.nativeHint":
      "You request and download your data export on the web.",
    "userDataRights.privacyCenter.export.intro":
      "A copy of your data as a ZIP file. We prepare it in the background; then you can download it here.",
    "userDataRights.privacyCenter.export.request": "Request data export",
    "userDataRights.privacyCenter.export.requesting": "Requesting …",
    "userDataRights.privacyCenter.export.pending":
      "Your export is being prepared. Please check back later.",
    "userDataRights.privacyCenter.export.failed":
      "The last export failed to build. You can try again.",
    "userDataRights.privacyCenter.export.ready": "Your export is ready.",
    "userDataRights.privacyCenter.export.download": "Download export",
    "userDataRights.privacyCenter.export.availableUntil": "Available until {date}",
    "userDataRights.privacyCenter.export.requestNew": "Request a new export",

    "userDataRights.privacyCenter.restriction.title": "Freeze your account",
    "userDataRights.privacyCenter.restriction.explainer":
      "For a break, without deleting anything: you are signed out and cannot sign in again until support unlocks your account. What you share with others keeps running.",
    "userDataRights.privacyCenter.restriction.restrict": "Freeze account",
    "userDataRights.privacyCenter.restriction.dialogTitle": "Freeze your account?",
    "userDataRights.privacyCenter.restriction.dialogDescription":
      "Nothing is deleted. You are signed out immediately and cannot sign in again until support unlocks your account. What you share with others keeps running.",

    "userDataRights.privacyCenter.deletion.title": "Delete account",
    "userDataRights.privacyCenter.deletion.explainer":
      "Your account is deleted after a grace period; until then you can cancel. Deleted: your name, email address, password and content that only ever belonged to you. Kept: what you share with others. A paid subscription is not cancelled by this.",
    "userDataRights.privacyCenter.deletion.short":
      "Your account is deleted after a grace period; until then you can cancel. You see all consequences before you confirm.",
    "userDataRights.privacyCenter.deletion.delete": "Delete account",
    "userDataRights.privacyCenter.deletion.cancel": "Cancel deletion",
    "userDataRights.privacyCenter.deletion.dialogTitle": "Delete your account?",
    "userDataRights.privacyCenter.deletion.dialogDescription":
      "Your account is deleted after a grace period; until then you can cancel. Deleted: your name, email address, password and content that only ever belonged to you. Kept: what you share with others. A paid subscription is not cancelled by this. We send you an email that tells you how to cancel.",

    "userDataRights.errors.download.notFound":
      "The download link is invalid or belongs to a different account.",
    "userDataRights.errors.download.expired":
      "Your download has expired. Please request a new export.",
    "userDataRights.errors.download.unavailable":
      "The export is not yet ready or has failed. Please check the status endpoint.",
    "userDataRights.errors.download.signedUrlNotSupported":
      "The download is currently unavailable due to a server configuration issue. The operator has been notified.",
  },
};

export const defaultTranslations: TranslationsByLocale = mergeTranslations(
  translationsByLocaleFromKeys(USER_DATA_RIGHTS_I18N),
  apexTranslations,
);
