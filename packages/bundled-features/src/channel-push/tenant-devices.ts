import { fetchOne, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { pushDeviceTable } from "./executor.ts";

export async function tenantHasPushDevices(db: TenantDb, tenantId: TenantId): Promise<boolean> {
  return (await fetchOne(db, pushDeviceTable, { tenantId })) !== undefined;
}
