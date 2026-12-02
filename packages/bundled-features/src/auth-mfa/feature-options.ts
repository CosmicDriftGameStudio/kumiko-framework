import type { MfaRequiredPolicy } from "./config.ts";
import type { AdminResetOptions } from "./handlers/admin-reset.write.ts";
import type { MfaFactor } from "./web/constants.ts";

export type AuthMfaFeatureOptions = {
  // HMAC secret for the stateless enable-flow token (carries the generated
  // TOTP secret + recovery-code hashes between enable.start and
  // enable.confirm). Distinct secret from any other token flow in the app —
  // do not reuse passwordReset.hmacSecret. Unset: MFA_SETUP_TOKEN_SECRET or
  // derived from the master secret when the boot binds the token secrets.
  readonly setupTokenSecret?: string;
  // otpauth:// URI issuer — shown in the user's authenticator app next to
  // the account label ("Kumiko: jane@example.com").
  readonly issuer: string;
  // HMAC secret for the login-flow challenge token (carries {userId,
  // tenantId} between the password-check and /auth/mfa/verify). Distinct
  // secret from setupTokenSecret — a compromised setup-token secret must
  // not also forge login challenges. Unset: same fallback as setupTokenSecret.
  readonly challengeTokenSecret?: string;
  // App-wide MFA enforcement default when no tenant row overrides it.
  // Tenant admins cannot loosen the policy (see tenantMayTightenRequiredPolicy), so this plus
  // system writes is the only way to set it. Defaults to "optional".
  readonly requiredPolicy?: MfaRequiredPolicy;
  // Opt-in: tenant admins may tighten (never loosen) the policy for their own tenant through the
  // tenant settings. The value inherited from the app default or the system row is the floor; a
  // value an operator wrote into the tenant row is not, since admins own that row and may lower it
  // to the inherited level. Operators set a floor through `requiredPolicy` or the system row.
  readonly tenantMayTightenRequiredPolicy?: boolean;
  // Opt-in: registers `auth-mfa:write:admin-reset` (an admin resets a member's second factor) and its
  // notification mail. Requires the delivery feature.
  readonly adminReset?: AdminResetOptions;
  // Second factors offered to users, default ["totp"]. A user has at most one
  // active factor; requiredPolicy is met by either. "email" needs `delivery`.
  readonly factors?: readonly MfaFactor[];
};
