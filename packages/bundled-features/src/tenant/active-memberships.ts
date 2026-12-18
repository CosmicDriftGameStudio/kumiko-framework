import { type DbRunner, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { decryptTenantNames } from "./decrypt-tenant-names.ts";
import { tenantMembershipsTable } from "./membership-table.ts";
import { tenantTable } from "./schema/tenant.ts";

export type ActiveMembership = { readonly tenantId: string; readonly tenantName: string | null };

type TenantRow = { id: string; name?: unknown; isEnabled?: unknown; status?: unknown };

// The tenants a person belongs to right now, read from the database by their userId and never from
// an input. Ended memberships have no row; a tenant that is disabled or being destroyed does not
// count, and neither does one whose tenant row cannot be read. Pass a db that can read across tenants.
async function activeTenantRows(
  db: DbRunner | TenantDb,
  userId: string,
): Promise<readonly { tenantId: string; tenant: TenantRow }[]> {
  const memberships = await selectMany<{ tenantId: string }>(db, tenantMembershipsTable, {
    userId,
  });
  if (memberships.length === 0) return [];
  const tenants = await selectMany<TenantRow>(db, tenantTable, {
    id: memberships.map((membership) => membership.tenantId),
  });
  const byId = new Map(tenants.map((tenant) => [tenant.id, tenant]));
  return memberships.flatMap(({ tenantId }) => {
    const tenant = byId.get(tenantId);
    // A membership whose tenant row cannot be read is not active: fail closed.
    return tenant !== undefined &&
      tenant.isEnabled !== false &&
      (tenant.status ?? "active") === "active"
      ? [{ tenantId, tenant }]
      : [];
  });
}

export async function activeMemberTenantIds(
  db: DbRunner | TenantDb,
  userId: string,
): Promise<ReadonlySet<string>> {
  return new Set((await activeTenantRows(db, userId)).map(({ tenantId }) => tenantId));
}

export async function activeMembershipsOf(
  db: TenantDb,
  userId: string,
  decryptContext: string,
): Promise<readonly ActiveMembership[]> {
  const rows = await activeTenantRows(db, userId);
  const named = await decryptTenantNames(
    rows.map(({ tenant }) => tenant),
    decryptContext,
  );
  const nameOf = new Map(named.map((tenant) => [tenant.id, tenant.name]));
  return rows.map(({ tenantId }) => {
    const name = nameOf.get(tenantId);
    return { tenantId, tenantName: typeof name === "string" ? name : null };
  });
}
