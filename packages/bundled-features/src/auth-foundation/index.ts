// Public API of the auth-foundation bundled-feature.

// For features that issue their own grants (an authorization code, a device token): a grant whose
// request began before the user's password or MFA state changed must not outlive that change.
export { credentialsChangedSince } from "../shared/index.ts";
export {
  type AccountClaimCleanup,
  EXT_ACCOUNT_CLAIM_CLEANUP,
  isAccountClaimCleanup,
  removeFactorsOfClaimedAccount,
} from "./account-claim-cleanup.ts";
export {
  type AdminResetCleanup,
  type AdminResetCredentialCount,
  type AdminResetDispatch,
  countAdminResetCredentials,
  EXT_ADMIN_RESET_CLEANUP,
  isAdminResetCleanup,
  removeAdminResetCredentials,
} from "./admin-reset-cleanup.ts";
export { revokeAllUserCredentials } from "./credential-revoker.ts";
export { authEnvSchema } from "./env.ts";
export {
  createAuthFoundationFeature,
  type ResolvedTenantResolver,
  resolveSessionStore,
  resolveTenantExistence,
  resolveTenantResolver,
  resolveTokenVerifier,
} from "./feature.ts";
export { resolveAnonymousAccessFromRegistry } from "./resolve-anonymous-access.ts";
export {
  type AuthProviderBaseDeps,
  type AuthProviderBuildDeps,
  type AuthProviderPlugin,
  type AuthVerifier,
  type CredentialRevoker,
  EXT_CREDENTIAL_REVOKER,
  EXT_SESSION_STORE,
  EXT_TENANT_EXISTENCE,
  EXT_TENANT_RESOLVER,
  EXT_TOKEN_VERIFIER,
  isAuthProviderPlugin,
  isCredentialRevoker,
  isSessionStoreProvider,
  isTenantExistenceProvider,
  isTenantResolverProvider,
  isTenantResolverTrust,
  isValidTokenShape,
  type SessionStore,
  type SessionStoreProvider,
  type TenantExistenceProvider,
  type TenantExistsFn,
  type TenantResolverFn,
  type TenantResolverProvider,
  type TenantResolverTrust,
  type TokenShape,
  tokenShapeKey,
  tokenShapeMatches,
} from "./types.ts";
