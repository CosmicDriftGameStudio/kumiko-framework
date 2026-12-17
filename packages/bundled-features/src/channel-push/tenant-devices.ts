import { fetchOne, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { pushDeviceTable } from "./executor.ts";

// The tenant comes from the db handle: a second tenantId argument that differs from it would be
// ignored by the tenant filter and answer for the handle's own tenant.
export async function tenantHasPushDevices(db: TenantDb): Promise<boolean> {
  return (await fetchOne(db, pushDeviceTable, { tenantId: db.tenantId })) !== undefined;
}

/** The members of a tenant with at least one registered device, so a job checks only people a push can reach. */
export async function pushDeviceUserIds(
  db: TenantDb,
  tenantId: TenantId,
): Promise<ReadonlySet<string>> {
  const rows = await selectMany<{ userId: string }>(
    db,
    pushDeviceTable,
    { tenantId },
    { fields: ["userId"] },
  );
  return new Set(rows.map((row) => row.userId));
}
