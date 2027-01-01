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
import { DELEGATED_DESTROY_HOOK_OWNERS } from "./delegated-destroy-hooks.ts";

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

export function validateTenantDataHookCoverage(features: readonly FeatureDefinition[]): void {
  const usages = features.flatMap((feature) =>
    feature.extensionUsages
      .filter((usage) => usage.extensionName === EXT_TENANT_DATA)
      .map((usage) => ({ entityName: usage.entityName, registeredBy: feature.name })),
  );
  const isDelegated = (usage: (typeof usages)[number]): boolean =>
    usage.registeredBy === TENANT_LIFECYCLE_FEATURE &&
    DELEGATED_DESTROY_HOOK_OWNERS.has(usage.entityName);
  const hookedEntities = new Set(usages.filter((u) => !isDelegated(u)).map((u) => u.entityName));
  const delegatedEntityNames = new Set(usages.filter(isDelegated).map((u) => u.entityName));
  // A delegated hook covers only the entity of the feature it was delegated for.
  const isCovered = (entityName: string, featureName: string): boolean =>
    hookedEntities.has(entityName) ||
    (delegatedEntityNames.has(entityName) &&
      DELEGATED_DESTROY_HOOK_OWNERS.get(entityName) === featureName);

  for (const feature of features) {
    for (const [entityName, entity] of entitiesOf(feature)) {
      if (isCovered(entityName, feature.name)) continue;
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

// validateTenantDataHookCoverage only sees `tenantOwned` fields; every other tenant-bound entity
// without a destroy hook would outlive its tenant silently.
export function warnIfEntitiesSurviveTenantDestroy(features: readonly FeatureDefinition[]): void {
  const usages = features.flatMap((feature) =>
    feature.extensionUsages.filter((usage) => usage.extensionName === EXT_TENANT_DATA),
  );
  const hooked = new Set(usages.map((usage) => usage.entityName));
  const surviving = features.flatMap((feature) =>
    [...entitiesOf(feature)]
      .filter(([entityName, entity]) => {
        // Not bound to one tenant, or purged by the stages through tenantRef.
        // systemStream is the global entities: the boot validator only allows the two together.
        if (entity.systemStream === true) return false;
        if (entity.tenantRef !== undefined) return false;
        // Forgotten by the tenant-row stage itself (forgetMemberships).
        if (entityName === "tenant-membership" && feature.name === "tenant") return false;
        const delegatedOwner = DELEGATED_DESTROY_HOOK_OWNERS.get(entityName);
        if (delegatedOwner !== undefined) return delegatedOwner !== feature.name;
        return !hooked.has(entityName);
      })
      .map(([entityName]) => `"${entityName}" (feature "${feature.name}")`),
  );
  // skip: every tenant-bound entity is covered.
  if (surviving.length === 0) return;
  log.warn(
    `tenant destroy will leave the rows of these entities behind: ${surviving.join(", ")}. Register r.applyExtension({ name: EXT_TENANT_DATA, entity, destroy }) for each, or a documented no-op destroy if its rows may outlive the tenant.`,
  );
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
