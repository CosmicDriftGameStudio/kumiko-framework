import type {
  TenantDataDestroyHook,
  TenantDataDestroyPhase,
} from "@cosmicdrift/kumiko-framework/engine";
import { AUDIT_FEATURE, accessLogTenantDestroyHook } from "../audit/index.ts";
import { AUTH_JOIN_LINK_FEATURE } from "../auth-email-password/index.ts";
import {
  joinLinkTenantDestroyHook,
  joinRequestTenantDestroyHook,
} from "../auth-join-link/index.ts";
import { BROADCASTS_FEATURE, broadcastTenantDestroyHook } from "../broadcasts/index.ts";
import { COMPLIANCE_PROFILES_FEATURE } from "../compliance-profiles/index.ts";
import { DATA_RETENTION_FEATURE } from "../data-retention/index.ts";
import {
  DELIVERY_FEATURE,
  DELIVERY_TENANT_DESTROY_ARCHIVE_REASON,
  notificationPolicyTenantDestroyHook,
} from "../delivery/index.ts";
import {
  FOLDERS_FEATURE_NAME,
  FOLDERS_TENANT_DESTROY_ARCHIVE_REASON,
  folderAssignmentTenantDestroyHook,
  folderTenantDestroyHook,
} from "../folders/index.ts";
import {
  accountTenantDestroyHook,
  LEDGER_FEATURE_NAME,
  LEDGER_TENANT_DESTROY_ARCHIVE_REASON,
  scheduleTenantDestroyHook,
  transactionTenantDestroyHook,
} from "../ledger/index.ts";
import { apiTokenTenantDestroyHook, PAT_FEATURE } from "../personal-access-tokens/index.ts";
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
  { entity: "api-token", owner: PAT_FEATURE, destroy: apiTokenTenantDestroyHook },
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
    entity: "notification-policy",
    owner: DELIVERY_FEATURE,
    destroy: notificationPolicyTenantDestroyHook,
    escapeHatchReason: DELIVERY_TENANT_DESTROY_ARCHIVE_REASON,
  },
  { entity: "join-link", owner: AUTH_JOIN_LINK_FEATURE, destroy: joinLinkTenantDestroyHook },
  {
    entity: "join-request",
    owner: AUTH_JOIN_LINK_FEATURE,
    destroy: joinRequestTenantDestroyHook,
  },
  { entity: "broadcast", owner: BROADCASTS_FEATURE, destroy: broadcastTenantDestroyHook },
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

// Spread into literal r.applyExtension calls: the few-shot corpus parser only reads literal entity names.
export function delegatedDestroyHookOptions(entity: string): {
  readonly destroy: TenantDataDestroyHook;
  readonly phase?: TenantDataDestroyPhase;
  readonly escapeHatch?: { readonly reason: string };
} {
  const hook = DELEGATED_DESTROY_HOOKS.find((candidate) => candidate.entity === entity);
  if (hook === undefined)
    throw new Error(`No delegated destroy hook registered for entity "${entity}"`);
  return {
    destroy: hook.destroy,
    ...(hook.phase !== undefined && { phase: hook.phase }),
    ...(hook.escapeHatchReason !== undefined && {
      escapeHatch: { reason: hook.escapeHatchReason },
    }),
  };
}
