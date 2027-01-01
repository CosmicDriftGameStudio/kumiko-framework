export { deletionTokenSecretEnvSchema } from "./env.ts";
export { createUserDataRightsFeature } from "./feature.ts";
export { resolveForgetRunArgs } from "./handlers/run-forget-cleanup.write.ts";
export {
  denyIfTargetBeyondAdminReach,
  resolveAdminReachOverUser,
  TARGET_USER_IN_OTHER_TENANTS,
  TARGET_USER_NOT_IN_ADMIN_TENANT,
  TARGET_USER_OUTRANKS_ACTOR,
} from "./lib/deny-if-target-beyond-admin-reach.ts";
export { isSystemAdminActor } from "./lib/is-admin-actor.ts";
// Reconcile existing data once before re-enabling read_users rebuilds.
// See the library documentation for the required procedure.
export { backfillUserLifecycleEvents, updateUserLifecycle } from "./lib/update-user-lifecycle.ts";
export { DATA_RIGHTS_MEMBER_ROW_ACTIONS } from "./member-row-actions.ts";
export type { UserDataRightsOptions } from "./options.ts";
export type {
  SendExportFailedEmailFn,
  SendExportReadyEmailFn,
} from "./run-export-jobs.ts";
export type { SendDeletionExecutedEmailFn } from "./run-forget-cleanup.ts";
// Exported so app tests can run export/forget deterministically instead of
// waiting for the job cron.
// Shared retention-to-strategy mapping: other EXT_USER_DATA delete hooks that
// independently consult a DIFFERENT entity's retention (for example,
// the host-entity check in notes-history's user-data-hooks.ts) reuse this instead of
// re-deriving the anonymize/delete split.
export {
  createUserErasureRun,
  createUserForgetProgress,
  eraseExportJobsOfUser,
  policyToStrategy,
  readUserToErase,
  runForgetCleanup,
  runUserDeleteHooks,
} from "./run-forget-cleanup.ts";
export type { UserExportBundle } from "./run-user-export.ts";
export { runUserExport } from "./run-user-export.ts";
export { downloadAttemptEntity, downloadAttemptsTable } from "./schema/download-attempt.ts";
export { exportDownloadTokenEntity, exportDownloadTokensTable } from "./schema/download-token.ts";
export {
  ACTIVE_JOB_CONSTRAINT,
  EXPORT_JOB_STATUS,
  type ExportJobStatus,
  exportJobEntity,
  exportJobsTable,
} from "./schema/export-job.ts";
export {
  TENANT_MODEL_CONFIG_KEY,
  USER_DATA_RIGHTS_FEATURE,
  UserDataRightsHandlers,
  UserDataRightsJobs,
  UserDataRightsQueries,
  UserDataRightsScreens,
} from "./web/constants.ts";
