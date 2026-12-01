import { defineEntityUpdateHandler, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { refuseProtectedTenant } from "../protected-tenants.ts";
import { tenantEntity } from "../schema/tenant.ts";

// The generated edit screen writes through the entity-convention handler, so it needs the same
// protected-tenant guard as tenant:write:update. The spread keeps the convention brand that
// defineWriteHandler would drop.
export function createConventionUpdateWrite(protectedTenantIds: readonly TenantId[]) {
  const conventionUpdate = defineEntityUpdateHandler("tenant", tenantEntity, {
    access: { roles: ["SystemAdmin"] },
    // Duplicate of tenant:write:update with weaker logic.
    agent: { expose: false },
  });
  return {
    ...conventionUpdate,
    handler: async (...args: Parameters<typeof conventionUpdate.handler>) =>
      refuseProtectedTenant(protectedTenantIds, propertyOf(args[0].payload, "id")) ??
      (await conventionUpdate.handler(...args)),
  };
}
