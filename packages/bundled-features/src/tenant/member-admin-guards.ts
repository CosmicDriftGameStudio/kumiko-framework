import { type DbRow, fetchOne, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  parseTenantId,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AccessDeniedError,
  NotFoundError,
  ValidationError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { fetchGlobalRoles } from "./live-tenant-roles.ts";
import { findRoleAboveActor, unassignableMembershipRoleError } from "./membership-roles.ts";
import { tenantMembershipsTable } from "./membership-table.ts";

type MemberTarget = { readonly userId: string; readonly tenantId?: string | undefined };

// Admins (not SystemAdmins) act on their session tenant only and never on themselves; the
// answer for "themselves" belongs to the caller: removing and signing out report different errors.
function adminScopeFailure(
  user: SessionUser,
  payload: MemberTarget,
  selfFailure: WriteFailure,
): WriteFailure | undefined {
  if (payload.tenantId !== undefined && payload.tenantId !== user.tenantId) {
    return writeFailure(
      new AccessDeniedError({
        message: "admins can only act on members of their own tenant",
        details: { reason: "foreign_tenant" },
      }),
    );
  }
  return payload.userId === user.id ? selfFailure : undefined;
}

function roleAboveCallerFailure(
  user: SessionUser,
  globalRoles: readonly string[],
  membershipRoles: readonly string[],
): WriteFailure | undefined {
  const heldAboveCaller = findRoleAboveActor(user.roles, globalRoles, membershipRoles);
  return heldAboveCaller === undefined
    ? undefined
    : writeFailure(unassignableMembershipRoleError(heldAboveCaller));
}

export function resolveTargetTenant(
  user: SessionUser,
  payload: MemberTarget,
  isSystemAdmin: boolean,
  selfFailure: WriteFailure,
): string | WriteFailure {
  const targetTenantId = isSystemAdmin ? payload.tenantId : user.tenantId;
  if (targetTenantId === undefined) {
    return writeFailure(
      new ValidationError({
        fields: [{ path: "tenantId", code: "required", i18nKey: "errors.validation.required" }],
      }),
    );
  }
  if (!isSystemAdmin) {
    const scopeFailure = adminScopeFailure(user, payload, selfFailure);
    if (scopeFailure !== undefined) return scopeFailure;
  }
  return targetTenantId;
}

export type LoadedMembership =
  | { readonly failure: WriteFailure }
  | { readonly existing: DbRow; readonly streamTenantId: TenantId };

export async function loadTargetMembership(
  db: TenantDb,
  userId: string,
  targetTenantId: string,
): Promise<LoadedMembership> {
  const streamTenantId = parseTenantId(targetTenantId);
  const existing =
    streamTenantId === null
      ? undefined
      : await fetchOne<DbRow>(db, tenantMembershipsTable, { userId, tenantId: streamTenantId });
  if (!existing || streamTenantId === null) {
    return {
      failure: writeFailure(
        new NotFoundError("membership", undefined, {
          i18nKey: "tenant.errors.membershipNotFound",
          i18nParams: { userId, tenantId: targetTenantId },
        }),
      ),
    };
  }
  return { existing, streamTenantId };
}

export async function callerRankFailure(
  db: TenantDb,
  user: SessionUser,
  userId: string,
  membershipRoles: readonly string[],
): Promise<WriteFailure | undefined> {
  const globalRoles = await fetchGlobalRoles(db, userId);
  return roleAboveCallerFailure(user, globalRoles, membershipRoles);
}
