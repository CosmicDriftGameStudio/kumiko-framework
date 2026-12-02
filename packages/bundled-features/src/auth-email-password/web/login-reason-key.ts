import type { LoginFailure } from "./auth-client.ts";

// Maps login-handler reason codes to i18n keys and optional interpolation parameters.
// Unknown codes fall back to `fallbackKey` (login: `auth.errors.loginFailed`).
export function reasonToKey(
  failure: LoginFailure,
  fallbackKey = "auth.errors.loginFailed",
): {
  readonly key: string;
  readonly params?: Readonly<Record<string, unknown>>;
} {
  switch (failure.reason) {
    case "invalid_credentials":
      return { key: "auth.errors.invalidCredentials" };
    case "invalid_login_code":
      return { key: "auth.errors.invalidLoginCode" };
    case "no_membership":
      return { key: "auth.errors.noMembership" };
    case "account_locked":
      if (failure.retryAfterSeconds !== undefined) {
        return {
          key: "auth.errors.accountLockedRetry",
          params: { minutes: Math.ceil(failure.retryAfterSeconds / 60) },
        };
      }
      return { key: "auth.errors.accountLocked" };
    case "email_not_verified":
      return { key: "auth.errors.emailNotVerified" };
    case "rate_limited":
      return { key: "auth.errors.rateLimited" };
    case "invalid_body":
      return { key: "auth.errors.invalidBody" };
    case "mfa_not_supported":
      return { key: "auth.errors.mfaNotSupported" };
    case "mfa_setup_required":
      return { key: "auth.errors.mfaSetupRequired" };
    case "invalid_invite_token":
      return { key: "auth.errors.invalidInviteToken" };
    case "invite_email_mismatch":
      return { key: "auth.errors.inviteEmailMismatch" };
    case "invite_already_accepted":
      return { key: "auth.errors.inviteAlreadyAccepted" };
    default:
      return { key: fallbackKey };
  }
}
