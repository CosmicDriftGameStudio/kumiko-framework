import {
  EXT_TENANT_DATA,
  type FeatureRegistrar,
  type TenantDataDestroyHook,
  type TenantDataDestroyPhase,
} from "@cosmicdrift/kumiko-framework/engine";
import { AUDIT_FEATURE, accessLogTenantDestroyHook } from "../audit/index.ts";
import { COMPLIANCE_PROFILES_FEATURE } from "../compliance-profiles/index.ts";
import { DATA_RETENTION_FEATURE } from "../data-retention/index.ts";
import {
  FOLDERS_TENANT_DESTROY_ARCHIVE_REASON,
  folderAssignmentTenantDestroyHook,
  folderTenantDestroyHook,
} from "../folders/user-data-hooks.ts";
import { FOLDERS_FEATURE_NAME } from "../folders/web/constants.ts";
import {
  accountTenantDestroyHook,
  LEDGER_TENANT_DESTROY_ARCHIVE_REASON,
  scheduleTenantDestroyHook,
  transactionTenantDestroyHook,
} from "../ledger/user-data-hooks.ts";
import { LEDGER_FEATURE_NAME } from "../ledger/web/constants.ts";
import {
  COMPLIANCE_PROFILE_ENTITY_NAME,
  complianceProfileTenantDestroyHook,
  RETENTION_OVERRIDE_ENTITY_NAME,
  retentionOverrideTenantDestroyHook,
} from "./retention-config-destroy-hooks.ts";

type DelegatedDestroyHook = {
  readonly entity: string;
  readonly owner: string;
  readonly destroy: TenantDataDestroyHook;
  readonly phase?: TenantDataDestroyPhase;
  readonly escapeHatchReason?: string;
};

// Registered by tenant-lifecycle because the owning feature cannot require it (cycle, or standalone
// use). Each hook no-ops when its owner is not mounted. Keyed by bare entity name, so coverage only
// counts it for the owner's entity, never an app entity that shares the name.
export const DELEGATED_DESTROY_HOOKS: readonly DelegatedDestroyHook[] = [
  {
    entity: COMPLIANCE_PROFILE_ENTITY_NAME,
    owner: COMPLIANCE_PROFILES_FEATURE,
    destroy: complianceProfileTenantDestroyHook,
    phase: "tenant-row",
  },
  {
    entity: RETENTION_OVERRIDE_ENTITY_NAME,
    owner: DATA_RETENTION_FEATURE,
    destroy: retentionOverrideTenantDestroyHook,
    phase: "tenant-row",
  },
  { entity: "access-log", owner: AUDIT_FEATURE, destroy: accessLogTenantDestroyHook },
  {
    entity: "account",
    owner: LEDGER_FEATURE_NAME,
    destroy: accountTenantDestroyHook,
    escapeHatchReason: LEDGER_TENANT_DESTROY_ARCHIVE_REASON,
  },
  {
    entity: "transaction",
    owner: LEDGER_FEATURE_NAME,
    destroy: transactionTenantDestroyHook,
    escapeHatchReason: LEDGER_TENANT_DESTROY_ARCHIVE_REASON,
  },
  {
    entity: "schedule",
    owner: LEDGER_FEATURE_NAME,
    destroy: scheduleTenantDestroyHook,
    escapeHatchReason: LEDGER_TENANT_DESTROY_ARCHIVE_REASON,
  },
  {
    entity: "folder",
    owner: FOLDERS_FEATURE_NAME,
    destroy: folderTenantDestroyHook,
    escapeHatchReason: FOLDERS_TENANT_DESTROY_ARCHIVE_REASON,
  },
  {
    entity: "folder-assignment",
    owner: FOLDERS_FEATURE_NAME,
    destroy: folderAssignmentTenantDestroyHook,
    escapeHatchReason: FOLDERS_TENANT_DESTROY_ARCHIVE_REASON,
  },
];

export const DELEGATED_DESTROY_HOOK_OWNERS: ReadonlyMap<string, string> = new Map(
  DELEGATED_DESTROY_HOOKS.map((hook) => [hook.entity, hook.owner]),
);

export function registerDelegatedDestroyHooks(r: Pick<FeatureRegistrar, "applyExtension">): void {
  for (const { entity, destroy, phase, escapeHatchReason } of DELEGATED_DESTROY_HOOKS) {
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity,
      destroy,
      ...(phase !== undefined && { phase }),
      ...(escapeHatchReason !== undefined && { escapeHatch: { reason: escapeHatchReason } }),
    });
  }
}
