// #region mount
import {
  createAuthMfaFeature,
  resolveMfaTokenSecrets,
} from "@cosmicdrift/kumiko-bundled-features/auth-mfa";

type MfaEnv = {
  readonly JWT_SECRET: string;
  readonly MFA_SETUP_TOKEN_SECRET?: string;
  readonly MFA_CHALLENGE_TOKEN_SECRET?: string;
};

// Put the result into your APP_FEATURES, next to auth-email-password.
export function mfaFeatureFromEnv(env: MfaEnv) {
  const secrets = resolveMfaTokenSecrets(env.JWT_SECRET, {
    ...(env.MFA_SETUP_TOKEN_SECRET && { setupTokenSecret: env.MFA_SETUP_TOKEN_SECRET }),
    ...(env.MFA_CHALLENGE_TOKEN_SECRET && {
      challengeTokenSecret: env.MFA_CHALLENGE_TOKEN_SECRET,
    }),
  });
  return createAuthMfaFeature({
    ...secrets,
    issuer: "Your App", // shown in the authenticator app next to the account label
  });
}
// #endregion mount
