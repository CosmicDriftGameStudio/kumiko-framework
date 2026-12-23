import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import { rehydrateCompoundTypes } from "../db/compound-types.ts";
import type { DbConnection } from "../db/connection.ts";
import { createTenantDb, entityTableFromRegistry } from "../db/index.ts";
import type { TenantDb } from "../db/tenant-db.ts";
import type { AppContext, Registry, TenantId } from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";

/** One entity of one tenant, as an event consumer sees it. */
export type ConsumedEntity = {
  readonly ctx: AppContext;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly entityName: string;
  readonly entityId: EntityId;
};

export function consumerTenantDb({
  ctx,
  tenantId,
  entityName,
  entityId,
}: ConsumedEntity): TenantDb {
  // @cast-boundary engine-bridge — a consumer context always carries the app's own connection.
  const db = ctx.db as DbConnection | undefined;
  // Thrown and not answered with "no row": the event has to be retried, or the search entry is lost.
  if (!db) {
    throw new InternalError({
      message: `search consumer: no db on the consumer context — cannot read the live row of "${entityName}" ${entityId}`,
    });
  }
  return createTenantDb({ db, tenantId });
}

/** The entity's current row without its sensitive fields; undefined once it is deleted. */
export async function readLiveProjectionRow(
  target: ConsumedEntity,
): Promise<Record<string, unknown> | undefined> {
  const { registry, entityName, entityId } = target;
  const entity = registry.getEntity(entityName);
  if (!entity) return undefined;
  const table = entityTableFromRegistry(registry, entityName, entity);
  const isSoftDeletable = Boolean(entity.softDelete && table["isDeleted"]);
  const row = await consumerTenantDb(target).fetchOne(table, {
    id: entityId,
    ...(isSoftDeletable && { isDeleted: false }),
  });
  if (!row) return undefined;
  const state = rehydrateCompoundTypes(row, entity);
  for (const [name, field] of Object.entries(entity.fields)) {
    if ("sensitive" in field && field.sensitive === true) delete state[name];
  }
  return state;
}
