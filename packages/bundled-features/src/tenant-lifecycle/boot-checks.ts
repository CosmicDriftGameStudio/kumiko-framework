import {
  bootRuleError,
  EXT_EXTERNAL_RESOURCE,
  EXT_INFRA_RESOURCE,
  EXT_SEARCH_ADAPTER,
  EXT_STORAGE_PROVIDER,
  EXT_TENANT_DATA,
  type FeatureDefinition,
  isTenantDataExtensionHooks,
  isTenantResourceExtensionHooks,
  type ResolvedPiiFlags,
} from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { entitiesOf } from "../shared/index.ts";
import { TENANT_LIFECYCLE_BOOT_RULES } from "./boot-rules.ts";
import { TENANT_LIFECYCLE_FEATURE } from "./constants.ts";
import {
  COMPLIANCE_PROFILE_ENTITY_NAME,
  RETENTION_OVERRIDE_ENTITY_NAME,
} from "./retention-config-destroy-hooks.ts";

const log = createFallbackLogger("kumiko:boot");

// V4: tenantOwned-entity-without-hook gate. Mirrors user-data-rights' V3
// (validateGdprPiiHookCoverage) but for EXT_TENANT_DATA. Registered as this
// feature's own `r.bootCheck()` (moved off the framework-internal
// boot-validator) — tenant-lifecycle owns EXT_TENANT_DATA
// (r.extendsRegistrar), so its own mount is the trigger, matching the
// original guard's "tenant-lifecycle mounted" gate exactly (unlike gating on
// a sibling feature, which would silently narrow coverage).

function hasTenantOwned(field: unknown): field is ResolvedPiiFlags {
  return (
    typeof field === "object" &&
    field !== null &&
    "tenantOwned" in field &&
    field.tenantOwned === true
  );
}

// Hooks tenant-lifecycle registers on behalf of standalone features (they cannot require it). They are
// keyed by bare entity name, so they only cover that entity of the owning feature, never an app entity
// that happens to share the name.
const DELEGATED_DESTROY_HOOK_OWNERS: Readonly<Record<string, string>> = {
  account: "ledger",
  transaction: "ledger",
  schedule: "ledger",
  folder: "folders",
  "folder-assignment": "folders",
  [COMPLIANCE_PROFILE_ENTITY_NAME]: "compliance-profiles",
  [RETENTION_OVERRIDE_ENTITY_NAME]: "data-retention",
  "access-log": "audit",
};

export function validateTenantDataHookCoverage(features: readonly FeatureDefinition[]): void {
  const hookedEntities = new Set<string>();
  const delegatedEntityNames = new Set<string>();
  for (const f of features) {
    for (const usage of f.extensionUsages) {
      if (usage.extensionName !== EXT_TENANT_DATA) continue;
      const isDelegated =
        f.name === TENANT_LIFECYCLE_FEATURE && usage.entityName in DELEGATED_DESTROY_HOOK_OWNERS;
      if (isDelegated) delegatedEntityNames.add(usage.entityName);
      else hookedEntities.add(usage.entityName);
    }
  }

  for (const feature of features) {
    for (const [entityName, entity] of entitiesOf(feature)) {
      if (hookedEntities.has(entityName)) continue;
      if (
        delegatedEntityNames.has(entityName) &&
        DELEGATED_DESTROY_HOOK_OWNERS[entityName] === feature.name
      ) {
        continue;
      }
      const tenantSubjectFields = Object.entries(entity.fields)
        .filter(([, field]) => hasTenantOwned(field))
        .map(([name]) => name);
      if (tenantSubjectFields.length === 0) continue;
      throw bootRuleError(TENANT_LIFECYCLE_BOOT_RULES.tenantSubjectWithoutDestroyHook, {
        message: `[kumiko:boot] Entity "${entityName}" (feature "${feature.name}") has tenant-subject fields (${tenantSubjectFields.join(", ")}) but no feature registers an EXT_TENANT_DATA destroy hook for it — tenant destroy never erases this data. Register r.applyExtension({ name: EXT_TENANT_DATA, entity: "${entityName}", destroy }) or a documented no-op if crypto-shredding covers it.`,
      });
    }
  }
}

const TENANT_RESOURCE_EXTENSIONS: ReadonlySet<string> = new Set([
  EXT_STORAGE_PROVIDER,
  EXT_SEARCH_ADAPTER,
  EXT_EXTERNAL_RESOURCE,
  EXT_INFRA_RESOURCE,
]);

// Malformed destroy registrations would otherwise only throw when a tenant
// destruction reaches the stage, possibly months after deploy, and stall the
// whole pipeline (stages.ts keeps its own throw as defense in depth). JS
// plugins and `as` casts slip past the type check.
export function validateTenantDestroyHookShapes(features: readonly FeatureDefinition[]): void {
  for (const feature of features) {
    for (const usage of feature.extensionUsages) {
      const isTenantData = usage.extensionName === EXT_TENANT_DATA;
      if (!isTenantData && !TENANT_RESOURCE_EXTENSIONS.has(usage.extensionName)) continue;
      const isValid = isTenantData
        ? isTenantDataExtensionHooks(usage.options)
        : isTenantResourceExtensionHooks(usage.options);
      if (isValid) continue;
      const requiredFn = isTenantData ? "destroy" : "destroyTenant";
      throw bootRuleError(TENANT_LIFECYCLE_BOOT_RULES.destroyFunctionMissing, {
        message: `[kumiko:boot] ${usage.extensionName} registration for "${usage.entityName}" (feature "${feature.name}") has no ${requiredFn} function — tenant destroy would fail at this stage.`,
      });
    }
  }
}

// `files-tenant-data` is opt-in (files stays usable without tenant-lifecycle),
// so a tenant-lifecycle app that mounts `files` but forgets it destroys the
// tenant's fileRef rows and storage binaries never — only a warning, since
// some apps legitimately handle file erasure themselves.
export function warnIfFilesMountedWithoutTenantData(features: readonly FeatureDefinition[]): void {
  const mounted = new Set(features.map((f) => f.name));
  // skip: nothing to cover (no files) or already covered.
  if (!mounted.has("files") || mounted.has("files-tenant-data")) return;
  log.warn(
    'feature "files" is mounted with "tenant-lifecycle" but "files-tenant-data" is not — tenant destroy will leave fileRef rows and stored file binaries behind. Mount createFilesTenantDataFeature() to cover them.',
  );
}
