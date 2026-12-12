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
    en: "When you sign in, you also enter a code from an app on your phone, for example Google Authenticator or 1Password.",
  },
  "auth-mfa.screen.auth-mfa-enable.subtitleWithEmail": {
    en: "When you sign in, you also enter a code from an app on your phone, for example Google Authenticator or 1Password. You only need one of the two: the app or the code by e-mail.",
  },
  "auth-mfa.screen.auth-mfa-disable.subtitle": {
    en: "Turn off two-step verification. Other sessions and access tokens are signed out.",
  },
  "auth-mfa.screen.auth-mfa-regenerate-recovery.subtitle": {
    en: "Replace all recovery codes. The new codes are shown only once.",
  },

  "mfa.enable.start": { en: "Set up authenticator app" },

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
    en: "Every time you sign in, we also send you a code by e-mail. The simplest choice without an authenticator app. To turn it on, you confirm once with a code we send you in a moment.",
  },
  "auth-mfa.screen.auth-mfa-disable-email.subtitle": {
    en: "You get a code by e-mail when you sign in. To turn it off you first confirm with a code.",
  },
  "screen:auth-mfa-enable-email.title": {
    en: "Code by e-mail",
  },
  "screen:auth-mfa-disable-email.title": { en: "Code by e-mail: on" },
  "mfa.enableEmail.start": { en: "Turn on e-mail code" },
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
  "auth-mfa.config.required": { en: "Two-step verification required" },
  "auth-mfa.config.required.description": {
    en: "Who has to sign in with two-step verification. Stricter than the default is possible, weaker is not.",
  },
  "auth-mfa.errors.policyOnlyTighten": {
    en: "The requirement can only be tightened, not relaxed below the inherited setting.",
  },
  "screen:auth-mfa-tenant.title": { en: "Two-step verification" },
  "screen:auth-mfa-system.title": { en: "Two-step verification defaults" },
  "auth-mfa.settings": { en: "Two-step verification" },
  "auth-mfa.settings.system": { en: "Two-step verification defaults" },
  "auth-mfa.settings.section": { en: "Sign-in requirement" },
  "config:entity:__config-edit__:field:required:option:optional": { en: "Optional" },
  "config:entity:__config-edit__:field:required:option:systemAdmins": {
    en: "Required for system administrators",
  },
  "config:entity:__config-edit__:field:required:option:admins": {
    en: "Required for administrators",
  },
  "config:entity:__config-edit__:field:required:option:all": { en: "Required for everyone" },
  "auth-mfa:notify.admin-reset.label": { en: "Two-step verification reset by an administrator" },
  "screen:auth-mfa-admin-reset.title": { en: "Reset two-step verification" },
  "auth-mfa.screen.auth-mfa-admin-reset.subtitle": {
    en: "For when the person can no longer get the code for the second step and has no recovery codes left. If the person belongs to this organization only, their passkeys are removed too and they are signed out everywhere. Otherwise their passkeys stay and they are signed out of this organization only. They receive an email and then set up two-step verification again. Confirm with your own password and code.",
  },
  "mfa.adminReset.submit": { en: "Reset" },
  "mfa.adminReset.done": {
    en: "Two-step verification was reset, and the person is signed out of this organization and notified by email. Passkeys are removed only if the person belongs to no other organization; otherwise they stay, and the person removes the passkey of a lost device under Account & Security.",
  },
  "auth-mfa:entity:__action-form__:field:currentPassword": { en: "Your password" },
  "auth-mfa:entity:__action-form__:field:mfaCode": { en: "Your code from the authenticator app" },
  "auth-mfa:entity:__action-form__:field:userId": { en: "Person" },
};
