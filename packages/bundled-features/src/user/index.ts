export { isActiveSystemAdmin, listActiveSystemAdminIds } from "./active-system-admins.ts";
export { UserCommandSchemas } from "./command-schemas.ts";
export {
  backfillUserStreamTenants,
  backfillUserStreamTenantsWithDerivedState,
  type UserStreamBackfillResult,
  type UserStreamBackfillWithDerivedStateResult,
} from "./db/queries/stream-tenant-backfill.ts";
export { createUserFeature } from "./feature.ts";
export {
  normalizeStoredUserEmails,
  type StoredEmailNormalizationResult,
} from "./normalize-stored-emails.ts";
export {
  isPrincipalBlocked,
  isPrincipalBlockedForNewAuth,
  isPrincipalRowBlocked,
  principalStatusPlugin,
} from "./principal-status.ts";
export { resolveUserDisplayNames } from "./resolve-display-names.ts";
export { resolveVerifiedUserEmail } from "./resolve-verified-user-email.ts";
export type { UserStatus } from "./schema/user.ts";
export {
  USER_ANONYMIZED_DISPLAY_NAME,
  USER_ANONYMIZED_EMAIL_DOMAIN,
  USER_ANONYMIZED_EMAIL_PREFIX,
  USER_DELETED_DISPLAY_NAME,
  USER_DELETED_EMAIL_PREFIX,
  USER_STATUS,
  userEntity,
  userTable,
} from "./schema/user.ts";
export { USER_FEATURE, UserErrors, UserHandlers, UserQueries } from "./web/constants.ts";
