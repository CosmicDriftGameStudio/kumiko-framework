import {
  access,
  defineWriteHandler,
  type EventDef,
  emitEvent,
  mayOverrideTenant,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  ConflictError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { generateId, parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import {
  callerRankFailure,
  loadTargetMembership,
  resolveTargetTenant,
} from "../member-admin-guards.ts";
import { revokeMemberSessions } from "../member-revocation.ts";
import {
  MEMBER_SIGNED_OUT_AGGREGATE_TYPE,
  type MemberSignedOutPayload,
} from "../member-signed-out-event.ts";
import { TenantErrors } from "../web/constants.ts";

function cannotSignOutSelfFailure(): WriteFailure {
  return writeFailure(
    new ConflictError({
      message: "cannot sign yourself out from the member list",
      i18nKey: "tenant.errors.cannotSignOutSelf",
      details: { reason: TenantErrors.cannotSignOutSelf },
    }),
  );
}

export function createSignOutMemberWrite(memberSignedOut: EventDef<MemberSignedOutPayload>) {
  return defineWriteHandler({
    name: "signOutMember",
    // tenantId is required for SystemAdmin (cross-tenant); admins act on their session tenant only.
    schema: z.object({ userId: z.string(), tenantId: z.string().optional() }),
    access: { roles: ["SystemAdmin", ...access.admin] },
    systemScope: true,
    description:
      "Signs a member out of all their sessions in one tenant; the person stays a member and signs in again, and their personal access tokens stay valid. Admins sign out members of their own tenant (not themselves, not anyone holding a role above their own), SystemAdmins any tenant via tenantId.",
    agent: { risk: "high" },
    handler: async (event, ctx) => {
      const { systemDb } = ctx;
      const isSystemAdmin = mayOverrideTenant(event.user);
      const targetTenantId = resolveTargetTenant(
        event.user,
        event.payload,
        isSystemAdmin,
        cannotSignOutSelfFailure(),
      );
      if (typeof targetTenantId !== "string") return targetTenantId;
      const db = isSystemAdmin
        ? systemDb.acknowledgeCrossTenant("SystemAdmin manages memberships across tenants")
        : systemDb.assertTenantMatch(event.user.tenantId);
      const membership = await loadTargetMembership(db, event.payload.userId, targetTenantId);
      if ("failure" in membership) return membership.failure;

      if (!isSystemAdmin) {
        const roleFailure = await callerRankFailure(
          db,
          event.user,
          event.payload.userId,
          parseRoles(membership.existing["roles"]),
        );
        if (roleFailure !== undefined) return roleFailure;
      }

      const revokeFailure = await revokeMemberSessions(ctx, targetTenantId, event.payload.userId);
      if (revokeFailure !== undefined) return revokeFailure;

      // The session revoke is appended by the system user on the SYSTEM stream; this event is the
      // audit entry that names the acting admin.
      await emitEvent(ctx, memberSignedOut, {
        aggregateId: generateId(),
        aggregateType: MEMBER_SIGNED_OUT_AGGREGATE_TYPE,
        payload: { userId: event.payload.userId, tenantId: targetTenantId },
        expectedVersion: 0,
      });

      return {
        isSuccess: true as const,
        data: { userId: event.payload.userId, tenantId: targetTenantId },
      };
    },
  });
}
