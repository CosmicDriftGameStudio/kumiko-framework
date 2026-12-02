// Server-side, boot-validated i18n keys — screen titles/descriptions the
// engine requires every registered r.screen to declare, plus the title and
// field labels agent lint requires for exposed write handlers. Distinct from
// web/i18n.ts (the client's free-form UI-string bundle) — see
// personal-access-tokens/i18n.ts for the same split.
import { handlerFieldLabelKey, handlerTitleKey } from "@cosmicdrift/kumiko-framework/engine";
import { AuthMfaHandlers as H } from "./web/constants.ts";

type LocalizedString = { readonly en: string };

export const AUTH_MFA_FEATURE_I18N: Readonly<Record<string, LocalizedString>> = {
  "auth-mfa:notify.mfa-email-code.label": { en: "Two-step verification code" },
  "auth-mfa:notify.mfa-email-disable-code.label": { en: "Two-step verification turn-off code" },
  "auth-mfa:notify.mfa-email-setup-code.label": { en: "Two-step verification setup code" },
  [handlerTitleKey(H.enableConfirm)]: { en: "Confirm two-step verification setup" },
  [handlerFieldLabelKey(H.enableConfirm, "setupToken")]: { en: "Setup token" },
  [handlerFieldLabelKey(H.enableConfirm, "code")]: { en: "Code" },
  [handlerTitleKey(H.enableEmailConfirm)]: { en: "Confirm e-mail two-step verification setup" },
  [handlerFieldLabelKey(H.enableEmailConfirm, "requestId")]: { en: "Request" },
  [handlerFieldLabelKey(H.enableEmailConfirm, "code")]: { en: "Code" },
  [handlerTitleKey(H.disableEmailConfirm)]: { en: "Turn off e-mail two-step verification" },
  [handlerFieldLabelKey(H.disableEmailConfirm, "requestId")]: { en: "Request" },
  [handlerFieldLabelKey(H.disableEmailConfirm, "code")]: { en: "Code" },
  "screen:auth-mfa-enable.title": {
    en: "Two-step verification",
  },

  "auth-mfa.screen.auth-mfa-enable.subtitle": {
    en: "Enter an additional code from an authenticator app when you sign in.",
  },
  "auth-mfa.screen.auth-mfa-enable.subtitleWithEmail": {
    en: "Enter an additional code by e-mail or from an authenticator app when you sign in.",
  },
  "auth-mfa.screen.auth-mfa-disable.subtitle": {
    en: "Turn off two-step verification. Other sessions and access tokens are signed out.",
  },
  "auth-mfa.screen.auth-mfa-regenerate-recovery.subtitle": {
    en: "Replace all recovery codes. The new codes are shown only once.",
  },

  "mfa.enable.start": { en: "Start setup" },

  "mfa.enable.reveal.title": { en: "Set up your authenticator app" },
  "mfa.enable.reveal.warning": {
    en: "Save your recovery codes now — for security everything on this screen is shown only this once.",
  },
  "mfa.enable.reveal.qr": { en: "Scan this QR code" },
  "mfa.enable.reveal.secret": { en: "Or enter this code manually" },
  "mfa.enable.reveal.recoveryCodes": { en: "Recovery codes" },
  "mfa.enable.reveal.savedCodes": { en: "I have saved my recovery codes." },

  "mfa.enable.confirm.submit": { en: "Enable" },
  "mfa.enable.confirm.done": { en: "Two-step verification is now enabled." },

  "screen:auth-mfa-disable.title": { en: "Disable two-step verification" },
  "mfa.disable.submit": { en: "Disable" },
  "mfa.disable.done": { en: "Two-step verification is now turned off." },

  "screen:auth-mfa-regenerate-recovery.title": { en: "Generate new recovery codes" },
  "mfa.regenerate.submit": { en: "Generate new codes" },
  "mfa.regenerate.reveal.title": { en: "Your new recovery codes" },
  "mfa.regenerate.reveal.warning": {
    en: "Save these codes now — they are shown only this once, and your previous codes no longer work.",
  },

  // Field label for the confirm step's pseudo-entity (`__action-form__`, see
  // action-form-shim.ts) — required by the i18n boot-validator
  // (requiredKeysFromScreen); the declarative renderer resolves this through
  // the schema payload, not a client component's t().
  "auth-mfa:entity:__action-form__:field:code": { en: "Code" },

  "auth-mfa.screen.auth-mfa-enable-email.subtitle": {
    en: "Receive a sign-in code by e-mail instead of using an authenticator app.",
  },
  "auth-mfa.screen.auth-mfa-disable-email.subtitle": {
    en: "You get a code by e-mail when you sign in. To turn it off you first confirm with a code.",
  },
  "screen:auth-mfa-enable-email.title": {
    en: "Code by e-mail",
  },
  "screen:auth-mfa-disable-email.title": { en: "Code by e-mail: on" },
  "mfa.enableEmail.start": { en: "Send code" },
  "mfa.enableEmail.reveal.title": { en: "Check your inbox" },
  "mfa.enableEmail.reveal.hint": {
    en: "We sent a 6-digit code to this address. Enter it below to turn on the e-mail code.",
  },
  "mfa.enableEmail.done": {
    en: "The e-mail code is now turned on.",
  },
  "mfa.email.reveal.sentTo": { en: "Code sent to" },
  "mfa.disableEmail.start": { en: "Turn off" },
  "mfa.disableEmail.reveal.title": { en: "Check your inbox" },
  "mfa.disableEmail.reveal.hint": {
    en: "We sent a 6-digit code to this address. Enter it below to turn off the e-mail code.",
  },
};
