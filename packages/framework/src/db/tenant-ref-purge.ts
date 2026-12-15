import type { DbRunner } from "@cosmicdrift/kumiko-types/db-connection";
import type { EntityTableMeta } from "@cosmicdrift/kumiko-types/entity-table-meta-types";
import type { EscapeHatchReporter } from "@cosmicdrift/kumiko-types/handlers";
import type { Registry, TenantId } from "../engine/types/index.ts";
import { createTenantDb, type ExecutorManagedTenantDb } from "./tenant-db.ts";
import { withExecutorManagedWrites } from "./tenant-db-runner-binding.ts";

export const TENANT_REF_PURGE_REASON =
  "tenant-destroy deletes projection rows that reference the destroyed tenant through tenantRef";

export type TenantRefTarget = {
  readonly projectionName: string;
  readonly table: EntityTableMeta;
  readonly column: string;
};

export function tenantRefTargetsOf(registry: Registry): readonly TenantRefTarget[] {
  const targets: TenantRefTarget[] = [];
  for (const projection of registry.getAllProjections().values()) {
    if (projection.tenantRef === undefined) continue;
    targets.push({
      projectionName: projection.name,
      table: projection.table,
      column: projection.tenantRef,
    });
  }
  for (const projection of registry.getAllMultiStreamProjections().values()) {
    if (projection.tenantRef === undefined || projection.table === undefined) continue;
    targets.push({
      projectionName: projection.name,
      table: projection.table,
      column: projection.tenantRef,
    });
  }
  return targets;
}

// The write capability is the framework's own (projection tables are event-fed) and system mode
// lifts the tenant filter, since the rows sit under another tenant or the system tenant.
export async function purgeTenantRefRows(options: {
  readonly db: DbRunner;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly report: EscapeHatchReporter;
}): Promise<number> {
  const { db, registry, tenantId, report } = options;
  const targets = tenantRefTargetsOf(registry);
  if (targets.length === 0) return 0;
  const systemDb: ExecutorManagedTenantDb = createTenantDb({
    db: withExecutorManagedWrites(db),
    tenantId,
    mode: "system",
    reason:
      "tenant-destroy deletes projection rows that reference the destroyed tenant through tenantRef",
  });
  let deleted = 0;
  for (const { table, column } of targets) {
    report("global-write", TENANT_REF_PURGE_REASON);
    deleted += await systemDb.deleteMany(table, { [column]: tenantId });
  }
  return deleted;
}
