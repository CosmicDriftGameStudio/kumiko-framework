// Side-effect-free names that auth-email-password must know about sibling auth features without importing them.
// Both siblings import user and tenant, which already depend on auth-email-password, so a direct import would close a cycle.
export const AUTH_MFA_FEATURE = "auth-mfa" as const;
export const AUTH_MFA_EMAIL_FACTOR_START_HANDLER = "auth-mfa:write:enable-email-start" as const;
export const AUTH_PASSKEY_LOGIN_VERIFY_HANDLER = "auth-passkey:write:login-verify" as const;
export const AUTH_MFA_CHALLENGE_INFO_QUERY = "auth-mfa:query:challenge-info" as const;
export const AUTH_MFA_EMAIL_CHALLENGE_RESEND_HANDLER =
  "auth-mfa:write:email-challenge-resend" as const;
export {
  failureFromErrorField,
  isRecord,
  type KnownLoginFailureReason,
  type LoginFailure,
  parseRetryAfterSeconds,
} from "./login-failure.ts";
export { type LoginResponse, toLoginResponse } from "./login-response.ts";
