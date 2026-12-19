import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { tenantMembershipsTable } from "../tenant/index.ts";

// Roles that at least one member of this tenant holds, with how many people hold each. A default
// can only be set for such a role, so a typo or a role of another Verwaltung is refused.
export async function roleCountsOfTenant(
  db: TenantDb,
  tenantId: TenantId,
): Promise<ReadonlyMap<string, number>> {
  const members = await selectMany<{ roles: string }>(db, tenantMembershipsTable, { tenantId });
  const counts = new Map<string, number>();
  for (const member of members) {
    for (const role of new Set(parseRoles(member.roles))) {
      counts.set(role, (counts.get(role) ?? 0) + 1);
    }
  }
  return new Map([...counts].sort(([a], [b]) => compareByCodepoint(a, b)));
}
