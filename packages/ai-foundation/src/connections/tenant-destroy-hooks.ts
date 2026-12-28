// Per-row forget() through the executor, not a bulk delete: the entities are ES-managed, so a
// store-table write would be eventless and a rebuild would replay the create events and bring
// back the connection with its encrypted apiKey. Executor writes return {isSuccess:false}
// instead of throwing, so a failure is rethrown for the destroy pipeline's retry handling.

import { TENANT_LIFECYCLE_FEATURE } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type EntityDefinition,
  type FeatureDefinition,
  type TenantDataDestroyHook,
  type TenantDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import {
  AI_CONNECTION_ENTITY,
  AI_MODEL_CATALOG_ENTITY,
  aiConnectionEntity,
  aiModelCatalogEntity,
} from "./entities.ts";

const bootLog = createFallbackLogger("kumiko:boot");

async function forgetAllTenantRows(
  ctx: TenantDataHookCtx,
  entityName: string,
  entity: EntityDefinition,
): Promise<void> {
  const table = entityTableFromRegistry(ctx.registry, entityName, entity);
  const executor = createEventStoreExecutor(table, entity, { entityName });
  const rows = await ctx.db.selectMany<{ id: string }>(table, { tenantId: ctx.tenantId });
  const user = createSystemUser(ctx.tenantId);
  for (const row of rows) {
    const result = await executor.forget({ id: row.id }, user, ctx.db);
    if (!result.isSuccess) {
      throw new Error(
        `failed to forget ${entityName} ${row.id} for tenant ${ctx.tenantId}: ${result.error.message}`,
      );
    }
  }
}

export function createForgetTenantRowsHook(
  entityName: string,
  entity: EntityDefinition,
): TenantDataDestroyHook {
  return (ctx) => forgetAllTenantRows(ctx, entityName, entity);
}

// The framework's tenant-destroy boot check only sees tenantOwned fields, so a feature whose
// entities have none warns from its own boot check.
export function warnIfTenantDestroyIsUncovered(
  features: readonly FeatureDefinition[],
  coverage: {
    readonly featureName: string;
    readonly tenantDataFeatureName: string;
    readonly tenantDataExport: string;
    readonly leftBehind: string;
  },
): void {
  const mounted = new Set(features.map((f) => f.name));
  // skip: no tenant destruction, or already covered.
  if (!mounted.has(TENANT_LIFECYCLE_FEATURE) || mounted.has(coverage.tenantDataFeatureName)) {
    return;
  }
  bootLog.warn(
    `feature "${coverage.featureName}" is mounted with "tenant-lifecycle" but "${coverage.tenantDataFeatureName}" is not — tenant destroy will leave the tenant's ${coverage.leftBehind} behind. Mount ${coverage.tenantDataExport} to cover them.`,
  );
}

export const aiConnectionTenantDestroyHook = createForgetTenantRowsHook(
  AI_CONNECTION_ENTITY,
  aiConnectionEntity,
);

export const aiModelCatalogTenantDestroyHook = createForgetTenantRowsHook(
  AI_MODEL_CATALOG_ENTITY,
  aiModelCatalogEntity,
);
