export type { AppleGrant, AppleSend, AppleSigningKey } from "./apple-client.ts";
export { queueAppleRevocation } from "./apple-revocation.ts";
export {
  AUTH_EXTERNAL_IDENTITY_FEATURE,
  AuthExternalIdentityErrors,
  AuthExternalIdentityHandlers,
  AuthExternalIdentityQueries,
  EXTERNAL_IDENTITY_PROVIDERS,
  type ExternalIdentityProvider,
} from "./constants.ts";
export {
  adoptIdentity,
  createGuestAccount,
  type ExternalSignIn,
  linkIdentity,
  signInWithIdentity,
} from "./core.ts";
export { type VerifiedProviderIdentity, verifyProviderCredential } from "./credential.ts";
export { createAuthExternalIdentityFeature } from "./feature.ts";
export { createKeepAppleCodeHandler } from "./handlers/keep-apple-code.write.ts";
export {
  type AppleProviderOptions,
  type AppleRevocationOptions,
  type AuthExternalIdentityOptions,
  type ExternalIdentityProviderOptions,
  type NewAccountDetails,
  type NewAccountHooks,
  type NewAccountProvider,
  type ResolvedExternalIdentityOptions,
  resolveExternalIdentityOptions,
  type SignedInDetails,
  type StartSetting,
} from "./options.ts";
export {
  deleteIdentitiesOfUser,
  type ExternalIdentityRecord,
  identitiesOfUsers,
  isIdentityOfUser,
  userOfIdentity,
} from "./server-queries.ts";
export {
  IDENTITY_NONCE_RULES,
  type IdentityCredential,
  type IdentityNonceRule,
  type ProviderClaims,
  type ProviderVerification,
  type VerifiedIdentity,
  verifyIdentityToken,
} from "./verify-identity-token.ts";
