export { DATA_RETENTION_FEATURE } from "./constants.ts";
export type {
  EffectiveRetentionPolicy,
  ResolveForTenantArgs,
  ResolveRetentionPolicyArgs,
  ResolveTenantPresetArgs,
  RetentionOverride,
  RetentionPreset,
  RetentionPresetKey,
} from "./feature.ts";
export {
  createDataRetentionFeature,
  RETENTION_PRESETS,
  resolveRetentionPolicy,
  resolveRetentionPolicyForTenant,
  resolveTenantRetentionPreset,
  retentionKeepsRows,
  retentionOverrideSchema,
  SELECTABLE_RETENTION_PRESETS,
  tenantRetentionOverrideEntity,
  tenantRetentionOverrideTable,
} from "./feature.ts";
export { forgetRowAndEraseKeys, type RowForgetCause } from "./forget-row.ts";
export { computeCutoff, type Instant } from "./keep-for.ts";
export {
  type RetentionCleanupSkip,
  type RunRetentionCleanupArgs,
  type RunRetentionCleanupResult,
  runRetentionCleanup,
} from "./run-retention-cleanup.ts";
export {
  type RunStreamRetentionArgs,
  type RunStreamRetentionResult,
  runStreamRetention,
} from "./run-stream-retention.ts";
export {
  type BlockDeleteWindow,
  blockDeleteWindowsOfTenant,
  type DestructionHold,
  holdBlockDeleteRowsForDestruction,
  tenantHasBlockDeleteRows,
} from "./tenant-destruction-hold.ts";
