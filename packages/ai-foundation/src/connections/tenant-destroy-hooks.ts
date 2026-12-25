// Per-row forget() through the executor, not a bulk delete: the entities are ES-managed, so a
// store-table write would be eventless and a rebuild would replay the create events and bring
// back the connection with its encrypted apiKey. Executor writes return {isSuccess:false}
// instead of throwing, so a failure is rethrown for the destroy pipeline's retry handling.

import {
  createEventStoreExecutor,
  entityTableFromRegistry,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type EntityDefinition,
  type TenantDataDestroyHook,
  type TenantDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AI_CONNECTION_ENTITY,
  AI_MODEL_CATALOG_ENTITY,
  aiConnectionEntity,
  aiModelCatalogEntity,
} from "./entities.ts";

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

export const aiConnectionTenantDestroyHook = createForgetTenantRowsHook(
  AI_CONNECTION_ENTITY,
  aiConnectionEntity,
);

export const aiModelCatalogTenantDestroyHook = createForgetTenantRowsHook(
  AI_MODEL_CATALOG_ENTITY,
  aiModelCatalogEntity,
);
