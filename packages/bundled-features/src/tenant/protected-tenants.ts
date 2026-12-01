import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";

const TENANT_PROTECTED_ERROR = "tenant_protected";

const tenantProtectedErrorOpts = {
  i18nKey: "tenant.errors.tenantProtected",
  message: "This tenant is protected and cannot be renamed or disabled.",
};

export function refuseProtectedTenant(
  protectedTenantIds: readonly TenantId[],
  tenantId: unknown,
): WriteFailure | null {
  if (typeof tenantId !== "string") return null;
  // Postgres matches a uuid in any casing, so the guard has to as well.
  const wanted = tenantId.toLowerCase();
  if (!protectedTenantIds.some((id) => id.toLowerCase() === wanted)) return null;
  return writeFailure(new UnprocessableError(TENANT_PROTECTED_ERROR, tenantProtectedErrorOpts));
}
