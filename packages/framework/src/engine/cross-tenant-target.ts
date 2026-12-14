import { isSystemTenant, isUuid } from "@cosmicdrift/kumiko-types/identifiers";

// A crossTenant target is the tenant every row of the projection lands in. Anything but a real tenant id
// (empty, the system tenant, a slug the RLS policy cannot cast to uuid) would write rows nobody can read
// or fail on every event.
export function crossTenantTargetProblem(target: unknown): string | undefined {
  if (!isUuid(target) || isSystemTenant(target)) {
    return "targetTenant must be the uuid of a real tenant (not empty, not the system tenant) or a function returning one";
  }
  return undefined;
}
