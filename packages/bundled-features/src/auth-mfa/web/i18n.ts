// Default bundles for the auth-mfa feature UI, merged by
// authMfaClient() analogously to emailPasswordClient() from auth-email-password.
// Keys follow `auth.mfa.<area>.<slug>`.

import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";

export const defaultTranslations: TranslationsByLocale = {
  en: {
    "screen:auth-mfa-enable.title": "Two-step verification",
    "auth.mfa.verify.title": "Two-step verification",
    "auth.mfa.verify.subtitle":
      "Open the authenticator app on your phone and enter the 6-digit code. No phone at hand? Use a recovery code.",
    "auth.mfa.verify.code": "Code",
    "auth.mfa.verify.submit": "Verify",
    "auth.mfa.verify.submitting": "…",
    "auth.mfa.verify.backToLogin": "Back to sign in",
    "auth.mfa.verify.recoveryCode": "Recovery code",
    "auth.mfa.verify.recoverySubtitle":
      "Enter one of the recovery codes you saved when you set up two-step verification.",
    "auth.mfa.verify.useAuthenticatorCode": "Use the code from your app",
    "auth.mfa.verify.useRecoveryCode": "Use a recovery code instead",
    "auth.mfa.errors.invalidCode": "Invalid code. Please try again.",
    "auth.mfa.errors.codeIncomplete": "Please enter all 6 digits.",
    "auth.mfa.errors.invalidTotpCode": "Invalid code. Please try again.",
    "auth.mfa.errors.invalidChallengeToken": "Your sign-in has expired. Please sign in again.",
    "auth.mfa.errors.challengeExpired": "Your sign-in has expired. Please sign in again.",
    "auth.mfa.errors.tooManyAttempts": "Too many failed attempts. Please sign in again.",
    "auth.mfa.errors.tooManyAttemptsWithSeconds":
      "Too many failed attempts. Try again in {seconds} seconds, or sign in again.",
    "auth.mfa.errors.verifyFailed": "Verification failed.",
    "auth.mfa.errors.mfaAlreadyEnabled": "Two-step verification is already enabled.",
    "auth.mfa.errors.mfaNotEnabled": "Two-step verification is not enabled.",
    "auth.mfa.errors.reauthFailed": "Password or code is incorrect.",
    "auth.mfa.errors.resetNeedsOwnMfa":
      "Resetting needs an authenticator app on your own account. Set one up (turn off the e-mail code first if it is on), then try again.",
    "auth.mfa.errors.cannotResetOwn": "You cannot reset your own two-step verification here.",
    "auth.mfa.errors.resetNotAllowed": "This user's two-step verification cannot be reset.",
    "auth.mfa.errors.invalidSetupToken": "Setup expired. Please start again.",
    "auth.mfa.errors.setupFailed": "Setup failed. Please try again.",
    "auth.mfa.errors.invalidRecoveryCode": "Invalid recovery code.",
    "auth.mfa.enable.scanTitle": "Scan the QR code",
    "auth.mfa.enable.manualEntry": "Or enter manually:",
    "auth.mfa.enable.recoveryTitle": "Recovery codes",
    "auth.mfa.enable.copyKey": "Copy key",
    "auth.mfa.enable.copyRecoveryCodes": "Copy recovery codes",
    "auth.mfa.enable.recoveryHint":
      "Save these codes somewhere safe. They're shown only this once and let you back in if you lose your device.",
    "auth.mfa.enable.acknowledge": "I've saved my recovery codes.",
    "auth.mfa.enable.appHint":
      "Install an authenticator app on your phone, for example Google Authenticator or 1Password. It shows a new six-digit code every 30 seconds.",
    "auth.mfa.enable.appTitle": "Where does the code come from?",
    "auth.mfa.enable.code": "Code from your authenticator app",
    "auth.mfa.enable.connectHint":
      "Scan this picture with the app. Then enter the code the app shows.",
    "auth.mfa.enable.connectTitle": "Connect your phone",
    "auth.mfa.enable.done":
      "Two-step verification is on. From now on you also need the code from your app to sign in.",
    "auth.mfa.enable.intro": "After this, your password alone is no longer enough to sign in.",
    "auth.mfa.enable.noScan": "Scanning does not work? Type this key into the app:",
    "auth.mfa.enable.saveTitle": "Save the recovery codes and switch on",
    "auth.mfa.enable.start": "Continue",
    "auth.mfa.enable.submit": "Switch on",
    "auth.mfa.setup.title": "Set up two-step verification",
    "auth.mfa.setup.subtitle":
      "Your account needs a second step when you sign in. Choose how you get it.",
    "auth.mfa.setup.intro":
      "Scan the QR code with an authenticator app (e.g. Google Authenticator, 1Password).",
    "auth.mfa.setup.start": "Start setup",
    "auth.mfa.setup.confirm": "Complete setup",
    "auth.mfa.disable.title": "Disable two-step verification",
    "auth.mfa.disable.description":
      "Confirm with a code from your authenticator app or a recovery code. Your account will then be protected by your password alone.",
    "auth.mfa.disable.code": "Code from your authenticator app",
    "auth.mfa.disable.confirm": "Disable",
    "auth.mfa.disable.cancel": "Cancel",
    "auth.mfa.disable.trigger": "Disable two-step verification",
    "auth.mfa.regenerate.title": "Generate new recovery codes",
    "auth.mfa.regenerate.description":
      "Confirm with a code from your authenticator app. All existing recovery codes stop working immediately.",
    "auth.mfa.regenerate.code": "Code from your authenticator app",
    "auth.mfa.regenerate.confirm": "Generate new codes",
    "auth.mfa.regenerate.cancel": "Cancel",
    "auth.mfa.regenerate.trigger": "Generate new recovery codes",
    "auth.mfa.regenerate.newCodesTitle": "Your new recovery codes",
    "auth.mfa.regenerate.newCodesHint":
      "Save these codes somewhere safe. The old codes stop working immediately.",
    "auth.mfa.regenerate.acknowledge": "I've saved my new recovery codes.",
    "auth.mfa.regenerate.done": "Done",
    "auth.mfa.verify.emailSubtitle": "We sent a 6-digit code to {email}.",
    "auth.mfa.verify.emailCode": "Code from the e-mail",
    "auth.mfa.verify.resend": "Send new code",
    "auth.mfa.verify.resent": "A new code is on its way.",
    "auth.mfa.errors.invalidEmailCode": "Invalid code. Please try again.",
    "auth.mfa.errors.emailCodeExpired": "This code has expired. Please request a new one.",
    "auth.mfa.errors.mfaOtherFactorActive":
      "Another two-step verification method is already on. Turn it off first.",
    "auth.mfa.errors.noEmailAddress": "Your account has no e-mail address to send the code to.",
    "auth.mfa.errors.resendTooSoon": "Please wait a moment before requesting another code.",
    "auth.mfa.setup.chooseEmailHint": "We email you a code each time you sign in.",
    "auth.mfa.setup.chooseAppHint": "A code from an app such as Google Authenticator or 1Password.",
    "auth.mfa.setup.emailDone": "Code by e-mail is on",
    "auth.mfa.setup.chooseApp": "Authenticator app",
    "auth.mfa.setup.chooseEmail": "Code by e-mail",
    "auth.mfa.setup.emailIntro": "We will send a code to your account e-mail address.",
    "auth.mfa.setup.emailSentTo": "We sent a 6-digit code to {email}. Enter it to finish.",
  },
};

export { mergeTranslations } from "@cosmicdrift/kumiko-renderer";
