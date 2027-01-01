// Convention paths for the auth pages (reset/verify/signup/invite); apps build
// their magic-link appUrls from these. All mail now goes through delivery.

// Kept as a public re-export (not just internal call sites) — this feature's
// barrel is where consumers of the published package have always found
// hashPassword/verifyPassword; removing it is a breaking change that needs
// its own changeset + deliberate deprecation window, not a silent drop.
// Generic HMAC-signed single-purpose token helpers. Re-exported so
// app-specific out-of-band flows (subscriber-confirm, magic-links,
// invite-tokens) can use the same battle-tested signer/verifier
// instead of duplicating HMAC logic. The purpose string prevents
// cross-replay between flows.
export {
  hashPassword,
  normalizeEmail,
  signToken,
  TokenPurpose,
  type VerifyResult,
  verifyPassword,
  verifyToken,
} from "../shared/index.ts";
export { parseAuthUserRow } from "./auth-user-row.ts";
export type {
  BootstrapConfigValue,
  BootstrapDeps,
  BootstrapInvite,
  BootstrapInviteOutcome,
  BootstrapPlan,
  BootstrapReport,
  BootstrapSeedDeps,
  BootstrapSystemAdmin,
  BootstrapTenant,
  BootstrapTenantOutcome,
} from "./bootstrap.ts";
export { BootstrapPlanError, BootstrapWriteError, bootstrapTenants } from "./bootstrap.ts";
export type { AuthMailLocale } from "./email-templates.ts";
export type {
  AccountLockoutOptions,
  AccountUnlockOptions,
  AuthEmailPasswordOptions,
  EmailChangeOptions,
  EmailVerificationOptions,
  InviteOptions,
  LoginLinkOptions,
  PasswordResetOptions,
  SignupOptions,
} from "./feature.ts";
export { authEmailPasswordEnvSchema, createAuthEmailPasswordFeature } from "./feature.ts";
export {
  checkAssignableInviteRole,
  currentMembershipVersion,
  type InviteRolePolicy,
  inviteRolePolicyOf,
  nameWithoutAutolinks,
} from "./handlers/invite-create.write.ts";
export {
  gateEnforceLockout,
  gateResolveAuthUser,
  gateVerifyPassword,
  sessionForVerifiedUser,
  type VerifiedUserLookup,
} from "./handlers/login.write.ts";
export type { LoginCodeOptions } from "./handlers/request-login-code.write.ts";
export { LoginCodeNotificationType } from "./login-code-mail.ts";
export {
  LOGIN_LINK_REQUESTED_EVENT_QN,
  type LoginLinkRequestedPayload,
  loginLinkRequestedSchema,
} from "./login-link-requested-event.ts";
export { AuthMailNotificationTypes } from "./mail-notifications.ts";
export {
  AUTH_SELF_REGISTRATION_FEATURE,
  createAuthSelfRegistrationToggleFeature,
} from "./self-registration-toggle.ts";
export {
  type IssuedSignupActivation,
  type IssueSignupActivationArgs,
  issueSignupActivation,
  SIGNUP_ACTIVATION_NOTIFICATION_TYPE,
} from "./signup-activation.ts";
export {
  invalidateExistingSignupToken,
  SIGNUP_TOKEN_KEY_PREFIXES,
  storeSignupToken,
} from "./signup-token-store.ts";
export { assertSignedTokenSecretsLongEnough } from "./validate-options.ts";
export {
  type AuthPath,
  type AuthPaths,
  DEFAULT_AUTH_PATHS,
  DEFAULT_FORGOT_PASSWORD_PATH,
  makeAuthPaths,
} from "./web/auth-paths.ts";
export {
  AUTH_EMAIL_PASSWORD_FEATURE,
  AUTH_JOIN_LINK_FEATURE,
  AUTH_LOCKOUT_DEFAULT_DURATION_MINUTES,
  AUTH_LOCKOUT_DEFAULT_MAX_FAILED_ATTEMPTS,
  AuthErrors,
  AuthHandlers,
  AuthQueries,
  DEFAULT_LOGIN_METHODS,
  LOGIN_LINK_SESSION_EXCHANGE_METHOD,
  LOGIN_METHODS,
  type LoginMethod,
} from "./web/constants.ts";
