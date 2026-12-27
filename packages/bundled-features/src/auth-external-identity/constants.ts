export const AUTH_EXTERNAL_IDENTITY_FEATURE = "auth-external-identity";

export const EXTERNAL_IDENTITY_PROVIDERS = ["apple", "google"] as const;
export type ExternalIdentityProvider = (typeof EXTERNAL_IDENTITY_PROVIDERS)[number];

export const AuthExternalIdentityHandlers = {
  signIn: "auth-external-identity:write:sign-in",
  link: "auth-external-identity:write:link",
  unlink: "auth-external-identity:write:unlink",
  createGuest: "auth-external-identity:write:create-guest",
} as const;

export const AuthExternalIdentityQueries = {
  list: "auth-external-identity:query:external-identity:list",
} as const;

export const AuthExternalIdentityErrors = {
  invalidToken: "invalid_identity_token",
  identityTaken: "identity_taken",
  lastSignInMethod: "last_sign_in_method",
  notFound: "external_identity_not_found",
  emailNotVerified: "email_not_verified",
  unknownIdentity: "unknown_identity",
  originalSignInRequired: "original_sign_in_required",
} as const;

export const EXTERNAL_IDENTITY_GLOBAL_ROWS_REASON =
  "external identities belong to the global user and are resolved before any tenant is chosen";

export const EXTERNAL_IDENTITY_CREDENTIAL_REVOKE_REASON =
  "a removed sign-in identity must not leave sessions or access tokens open: unlinking signs the user out of every other session and revokes their tokens across all tenants";
