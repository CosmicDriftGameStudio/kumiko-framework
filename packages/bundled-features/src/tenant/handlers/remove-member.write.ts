import {
  createEventStoreExecutor,
  type DbRow,
  fetchOne,
  selectMany,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineWriteHandler,
  type HandlerContext,
  mayOverrideTenant,
  parseTenantId,
  type SessionUser,
  type TenantId,
  withResponseData,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AccessDeniedError,
  ConflictError,
  NotFoundError,
  ValidationError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import type { Redis } from "ioredis";
import * as z from "zod";
import {
  decryptStoredPii,
  REVOKE_ALL_SESSIONS_QN,
  REVOKE_PAT_TOKENS_OF_USER_QN,
} from "../../shared/index.ts";
import { userTable } from "../../user/index.ts";
import { cancelPendingInvitation } from "../cancel-pending-invitation.ts";
import { INVITATION_STATUS, tenantInvitationsTable } from "../invitation-table.ts";
import { assertNotLastTenantAdmin } from "../last-tenant-admin.ts";
import { findRoleAboveActor, unassignableMembershipRoleError } from "../membership-roles.ts";
import { tenantMembershipEntity, tenantMembershipsTable } from "../membership-table.ts";
import { TenantErrors } from "../web/constants.ts";

const executor = createEventStoreExecutor(tenantMembershipsTable, tenantMembershipEntity, {
  entityName: "tenant-membership",
});

type PendingInvitationCancel = {
  readonly userId: string;
  readonly tenantId: string;
  readonly actor: SessionUser;
  readonly streamTenantId: TenantId;
  readonly redis: Redis | undefined;
};

async function cancelPendingInvitationsOfUser(
  db: TenantDb,
  options: PendingInvitationCancel,
): Promise<WriteFailure | undefined> {
  const user = await fetchOne<{ email: string | null }>(db, userTable, { id: options.userId });
  if (!user?.email) return undefined;
  const email = (await decryptStoredPii(user.email, "email", "tenant:remove-member")).toLowerCase();

  const pendingInvitations = await selectMany<{ id: string; version: number }>(
    db,
    tenantInvitationsTable,
    { tenantId: options.tenantId, email, status: INVITATION_STATUS.pending },
  );
  for (const invitation of pendingInvitations) {
    const failure = await cancelPendingInvitation(
      db,
      invitation,
      options.actor,
      options.redis,
      options.streamTenantId,
    );
    if (failure) return failure;
  }
  return undefined;
}

// Admins (not SystemAdmins) act on their session tenant only and never on themselves.
function adminScopeFailure(
  user: SessionUser,
  payload: { readonly userId: string; readonly tenantId?: string | undefined },
): WriteFailure | undefined {
  if (payload.tenantId !== undefined && payload.tenantId !== user.tenantId) {
    return writeFailure(
      new AccessDeniedError({
        message: "admins can only remove members of their own tenant",
        details: { reason: "foreign_tenant" },
      }),
    );
  }
  if (payload.userId === user.id) {
    return writeFailure(
      new ConflictError({
        message: "cannot remove yourself from the tenant",
        i18nKey: "tenant.errors.cannotRemoveSelf",
        details: { reason: TenantErrors.cannotRemoveSelf },
      }),
    );
  }
  return undefined;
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

async function lastTenantAdminFailure(
  systemDb: NonNullable<HandlerContext["systemDb"]>,
  currentRoles: readonly string[],
  tenantId: string,
  userId: string,
): Promise<WriteFailure | undefined> {
  if (!currentRoles.includes("TenantAdmin")) return undefined;
  // assertNotLastTenantAdmin issues raw SQL, so it needs the raw runner, not
  // the tenant-scoped `db` — the count is filtered by the explicit tenantId.
  const lockRunner = systemDb.unsafeRaw(
    "tenant:write:removeMember last-TenantAdmin advisory lock + membership count",
  );
  return assertNotLastTenantAdmin(lockRunner, tenantId, userId, "remove");
}

// Revoke THIS tenant's sessions BEFORE the delete — a removed member must
// not keep a valid session for the window between the delete and a
// post-delete revoke. Sessions may not be mounted (registry lookup, see
// above). A failed revoke stops the removal, otherwise the member would be
// gone from the list while still signed in. If the delete then fails, the
// whole transaction rolls back, session rows included.
async function revokeMemberSessions(
  ctx: HandlerContext,
  tenantId: string,
  userId: string,
): Promise<WriteFailure | undefined> {
  if (!ctx.registry.getWriteHandler(REVOKE_ALL_SESSIONS_QN)) return undefined;
  const revoked = await ctx.dispatch.writeAs(createSystemUser(tenantId), REVOKE_ALL_SESSIONS_QN, {
    userId,
    tenantId,
  });
  return revoked.isSuccess ? undefined : revoked;
}

// Tokens stay as live rows after the membership delete (the resolver only checks live
// membership), so a re-invite would revive them. Revoked before the delete, like the sessions.
async function revokeMemberAccessTokens(
  ctx: HandlerContext,
  tenantId: string,
  userId: string,
): Promise<WriteFailure | undefined> {
  if (!ctx.registry.getWriteHandler(REVOKE_PAT_TOKENS_OF_USER_QN)) return undefined;
  const revoked = await ctx.dispatch.writeAs(
    createSystemUser(tenantId),
    REVOKE_PAT_TOKENS_OF_USER_QN,
    { userId },
  );
  return revoked.isSuccess ? undefined : revoked;
}

function resolveTargetTenant(
  user: SessionUser,
  payload: { readonly userId: string; readonly tenantId?: string | undefined },
  isSystemAdmin: boolean,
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
    const scopeFailure = adminScopeFailure(user, payload);
    if (scopeFailure !== undefined) return scopeFailure;
  }
  return targetTenantId;
}

type LoadedMembership =
  | { readonly failure: WriteFailure }
  | { readonly existing: DbRow; readonly streamTenantId: TenantId };

async function loadTargetMembership(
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

async function callerRankFailure(
  db: TenantDb,
  user: SessionUser,
  userId: string,
  membershipRoles: readonly string[],
): Promise<WriteFailure | undefined> {
  const targetUser = await fetchOne<{ readonly roles: unknown }>(db, userTable, { id: userId });
  return roleAboveCallerFailure(user, parseRoles(targetUser?.roles), membershipRoles);
}

export const removeMemberWrite = defineWriteHandler({
  name: "removeMember",
  // tenantId is required for SystemAdmin (cross-tenant); admins act on their session tenant only.
  schema: z.object({ userId: z.string(), tenantId: z.string().optional() }),
  access: { roles: ["SystemAdmin", ...access.admin] },
  systemScope: true,
  description:
    "Removes a user's membership in a tenant and signs their sessions in that tenant out, revokes their access tokens there, refusing to strip the tenant's last TenantAdmin; admins remove members of their own tenant (not themselves, not anyone holding a role above their own), SystemAdmins any tenant via tenantId.",
  agent: { risk: "high" },
  handler: async (event, ctx) => {
    const { systemDb } = ctx;
    const isSystemAdmin = mayOverrideTenant(event.user);
    const targetTenantId = resolveTargetTenant(event.user, event.payload, isSystemAdmin);
    if (typeof targetTenantId !== "string") return targetTenantId;
    const db = isSystemAdmin
      ? systemDb.acknowledgeCrossTenant("SystemAdmin manages memberships across tenants")
      : systemDb.assertTenantMatch(event.user.tenantId);
    const membership = await loadTargetMembership(db, event.payload.userId, targetTenantId);
    if ("failure" in membership) return membership.failure;
    const { existing, streamTenantId } = membership;

    const currentRoles = parseRoles(existing["roles"]);
    if (!isSystemAdmin) {
      const roleFailure = await callerRankFailure(
        db,
        event.user,
        event.payload.userId,
        currentRoles,
      );
      if (roleFailure !== undefined) return roleFailure;
    }
    const lastAdmin = await lastTenantAdminFailure(
      systemDb,
      currentRoles,
      targetTenantId,
      event.payload.userId,
    );
    if (lastAdmin !== undefined) return lastAdmin;

    const revokeFailure = await revokeMemberSessions(ctx, targetTenantId, event.payload.userId);
    if (revokeFailure !== undefined) return revokeFailure;
    const tokenFailure = await revokeMemberAccessTokens(ctx, targetTenantId, event.payload.userId);
    if (tokenFailure !== undefined) return tokenFailure;

    const result = await executor.delete(
      { id: existing["id"] as string }, // @cast-boundary db-row
      event.user,
      db,
      { streamTenantId },
    );
    if (!result.isSuccess) return result;

    const cancelFailure = await cancelPendingInvitationsOfUser(db, {
      userId: event.payload.userId,
      tenantId: targetTenantId,
      actor: event.user,
      streamTenantId,
      redis: ctx.services.redis,
    });
    if (cancelFailure !== undefined) return cancelFailure;

    return withResponseData(result, { ...event.payload, tenantId: targetTenantId });
  },
});
