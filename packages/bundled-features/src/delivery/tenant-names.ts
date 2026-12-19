import { type DbRunner, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { decryptTenantNames, tenantTable } from "../tenant/index.ts";

export async function loadTenantNames(
  db: DbRunner | TenantDb,
  tenantIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(tenantIds)];
  if (ids.length === 0) return new Map();
  const tenants = await decryptTenantNames(
    await selectMany<{ id: string; name: string }>(db, tenantTable, { id: { in: ids } }),
    "delivery:tenant-names",
  );
  return new Map(tenants.map((tenant) => [tenant.id, tenant.name]));
}
