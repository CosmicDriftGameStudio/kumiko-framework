import { isTokenBoundScope } from "../api/request-context-scopes.ts";
import { ROLES } from "../auth/roles.ts";
import { AccessDeniedError, FrameworkReasons } from "../errors/index.ts";
import type { SessionUser } from "./types/index.ts";

export function mayOverrideTenant(user: SessionUser): boolean {
  return user.roles.includes(ROLES.SystemAdmin) && !isTokenSession(user);
}

export function isTokenSession(user: SessionUser): boolean {
  return user.pat !== undefined || isTokenBoundScope();
}

function carriesTenantOverride(payload: unknown): boolean {
  return (
    typeof payload === "object" &&
    payload !== null &&
    "tenantIdOverride" in payload &&
    payload.tenantIdOverride !== undefined
  );
}

// A payload-supplied target tenant (tenantIdOverride) is the cross-tenant escape hatch:
// hasAccess passes a handler for any TenantAdmin, so the dispatcher refuses the field
// for everyone but a SystemAdmin before any handler sees it. Runs on the schema-parsed
// payload, so only handlers that declare the field are affected.
export function tenantOverrideDenied(
  user: SessionUser,
  parsedPayload: unknown,
): AccessDeniedError | undefined {
  if (!carriesTenantOverride(parsedPayload) || mayOverrideTenant(user)) return undefined;
  return new AccessDeniedError({
    details: {
      reason: isTokenSession(user)
        ? FrameworkReasons.tokenSessionTenantBound
        : FrameworkReasons.tenantOverrideRequiresSystemAdmin,
    },
  });
}
