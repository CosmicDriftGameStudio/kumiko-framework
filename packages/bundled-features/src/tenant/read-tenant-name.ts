import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import type { JobContext, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { decryptTenantNames } from "./decrypt-tenant-names.ts";
import { tenantTable } from "./schema/tenant.ts";

// The tenant row is global, so a tenant-scoped job reads it through the all-tenants runner; the
// calling job must hold the unsafeRaw grant. Falls back to the id when the row has no name.
export async function readTenantName(
  ctx: Pick<JobContext, "db">,
  tenantId: TenantId,
): Promise<string> {
  const row = await fetchOne<{ name?: unknown }>(ctx.db.unsafeRawAllTenants(), tenantTable, {
    id: tenantId,
  });
  const [named] = await decryptTenantNames(row ? [row] : [], tenantId);
  return typeof named?.name === "string" ? named.name : tenantId;
}
