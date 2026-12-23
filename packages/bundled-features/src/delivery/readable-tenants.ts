import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { access, hasAccess, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import type { UncheckedSystemDb } from "@cosmicdrift/kumiko-types/tenant-db-types";

type ReadableTenants = {
  readonly isSystemAdmin: boolean;
  readonly db: TenantDb;
  /** Belongs into every query: the scoped db alone still lets the platform's own rows through. */
  readonly tenantFilter: { readonly tenantId?: string };
};

/** A SystemAdmin reads every tenant, everyone else only their own. */
export function readableTenants(
  user: SessionUser,
  systemDb: UncheckedSystemDb,
  crossTenantReason: string,
): ReadableTenants {
  if (hasAccess(user, { roles: access.systemAdmin })) {
    const db = systemDb.acknowledgeCrossTenant(crossTenantReason);
    return { isSystemAdmin: true, db, tenantFilter: {} };
  }
  const { tenantId } = user;
  return { isSystemAdmin: false, db: systemDb.scopedTo(tenantId), tenantFilter: { tenantId } };
}
