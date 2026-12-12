// Pure constants so auth-mfa/web/ may import handler QNs
// and the screen id without pulling the feature's server runtime barrel.
import {
  AUTH_MFA_CHALLENGE_INFO_QUERY,
  AUTH_MFA_EMAIL_CHALLENGE_RESEND_HANDLER,
  AUTH_MFA_EMAIL_FACTOR_START_HANDLER,
  AUTH_MFA_FEATURE,
} from "../../auth-foundation/web/index.ts";

// Qualified write-handler names — feature is registered as "auth-mfa", each
// short `name` below gets auto-prefixed to "auth-mfa:write:<name>" by
// r.writeHandler. Exported so cross-feature wiring (login.write.ts,
// run-prod-app.ts) can reference them without hardcoding the string.
export { AUTH_MFA_FEATURE };

export const AuthMfaHandlers = {
  enableStart: "auth-mfa:write:enable-start",
  enableStartPreauth: "auth-mfa:write:enable-start-preauth",
  enableConfirm: "auth-mfa:write:enable-confirm",
  enableConfirmPreauth: "auth-mfa:write:enable-confirm-preauth",
  disable: "auth-mfa:write:disable",
  regenerateRecovery: "auth-mfa:write:regenerate-recovery",
  verify: "auth-mfa:write:verify",
  enableEmailStart: AUTH_MFA_EMAIL_FACTOR_START_HANDLER,
  enableEmailConfirm: "auth-mfa:write:enable-email-confirm",
  enableEmailStartPreauth: "auth-mfa:write:enable-email-start-preauth",
  disableEmailStart: "auth-mfa:write:disable-email-start",
  disableEmailConfirm: "auth-mfa:write:disable-email-confirm",
  emailChallengeResend: AUTH_MFA_EMAIL_CHALLENGE_RESEND_HANDLER,
  adminReset: "auth-mfa:write:admin-reset",
} as const;

export const MFA_FACTORS = ["totp", "email"] as const;
export type MfaFactor = (typeof MFA_FACTORS)[number];

export const AuthMfaQueries = {
  status: "auth-mfa:query:user-mfa:status",
  challengeInfo: AUTH_MFA_CHALLENGE_INFO_QUERY,
  mfaOptions: "auth-mfa:query:mfa-options",
} as const;

// Write-failure codes minted server-side into UnprocessableError (errors.ts).
// The client reads the i18n key straight off the write result
// (res.error.i18nKey) instead of re-deriving it from these codes.
export const AuthMfaErrorCodes = {
  mfaAlreadyEnabled: "mfa_already_enabled",
  mfaNotEnabled: "mfa_not_enabled",
  invalidSetupToken: "invalid_setup_token",
  invalidTotpCode: "invalid_totp_code",
  invalidRecoveryCode: "invalid_recovery_code",
  invalidChallengeToken: "invalid_challenge_token",
  tooManyAttempts: "too_many_attempts",
  mfaOtherFactorActive: "mfa_other_factor_active",
  invalidEmailCode: "invalid_email_code",
  emailCodeExpired: "email_code_expired",
  noEmailAddress: "mfa_no_email_address",
  resendTooSoon: "resend_too_soon",
  reauthFailed: "reauth_failed",
  resetNeedsOwnMfa: "reset_needs_own_mfa",
  cannotResetOwn: "cannot_reset_own",
  resetNotAllowed: "reset_not_allowed",
} as const;

export const MFA_EMAIL_RESEND_COOLDOWN_SECONDS = 30;

export const MFA_SETUP_TOKEN_TTL_MINUTES = 10;
export const MFA_CHALLENGE_TOKEN_TTL_MINUTES = 10;
export const MFA_PREAUTH_SETUP_TOKEN_TTL_MINUTES = 10;
export const MFA_VERIFY_MAX_ATTEMPTS = 5;
export const MFA_VERIFY_LOCKOUT_MINUTES = 5;

// Dormant custom-screen id — see personal-access-tokens/feature.ts for the
// same convention. App places it via r.nav in its logged-in settings area.
export const MFA_ENABLE_SCREEN_ID = "auth-mfa-enable";
export const MFA_DISABLE_SCREEN_ID = "auth-mfa-disable";
export const MFA_REGENERATE_RECOVERY_SCREEN_ID = "auth-mfa-regenerate-recovery";
export const MFA_ENABLE_EMAIL_SCREEN_ID = "auth-mfa-enable-email";
export const MFA_DISABLE_EMAIL_SCREEN_ID = "auth-mfa-disable-email";

export const MFA_CODE_LENGTH = 6;
export const MFA_ADMIN_RESET_SCREEN_ID = "auth-mfa-admin-reset";
