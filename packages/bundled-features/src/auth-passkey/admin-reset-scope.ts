import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { tenantMembershipsTable } from "../tenant/index.ts";

// Passkeys are global, so a tenant admin may only remove them when the person belongs to no other
// tenant. Every membership row counts, also one of a disabled tenant: unsure means not removable.
export async function belongsOnlyToTenant(
  db: TenantDb,
  userId: string,
  tenantId: string,
): Promise<boolean> {
  const memberships = await selectMany<{ tenantId: string }>(db, tenantMembershipsTable, {
    userId,
  });
  return memberships.length > 0 && memberships.every((m) => m.tenantId === tenantId);
}
