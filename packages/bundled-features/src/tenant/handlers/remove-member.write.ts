import {
  createEventStoreExecutor,
  fetchOne,
  selectMany,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  defineWriteHandler,
  type HandlerContext,
  mayOverrideTenant,
  type SessionUser,
  type TenantId,
  withResponseData,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  ConflictError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import type { Redis } from "ioredis";
import * as z from "zod";
import { decryptStoredPii } from "../../shared/index.ts";
import { userTable } from "../../user/index.ts";
import { cancelPendingInvitation } from "../cancel-pending-invitation.ts";
import { INVITATION_STATUS, tenantInvitationsTable } from "../invitation-table.ts";
import { assertNotLastTenantAdmin } from "../last-tenant-admin.ts";
import {
  callerRankFailure,
  loadTargetMembership,
  resolveTargetTenant,
} from "../member-admin-guards.ts";
import { revokeMemberAccessTokens, revokeMemberSessions } from "../member-revocation.ts";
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

function cannotRemoveSelfFailure(): WriteFailure {
  return writeFailure(
    new ConflictError({
      message: "cannot remove yourself from the tenant",
      i18nKey: "tenant.errors.cannotRemoveSelf",
      details: { reason: TenantErrors.cannotRemoveSelf },
    }),
  );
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
    const targetTenantId = resolveTargetTenant(
      event.user,
      event.payload,
      isSystemAdmin,
      cannotRemoveSelfFailure(),
    );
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
