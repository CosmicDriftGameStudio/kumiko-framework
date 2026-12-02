import {
  access,
  defineWriteHandler,
  type EventDef,
  emitEvent,
  mayOverrideTenant,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  ConflictError,
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { REVOKE_ALL_SESSIONS_QN } from "../../shared/index.ts";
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

function sessionsNotMountedFailure(): WriteFailure {
  return writeFailure(
    new UnprocessableError(TenantErrors.sessionsNotMounted, {
      message: "sessions are not mounted, so there is nothing to end",
      i18nKey: "tenant.errors.sessionsNotMounted",
    }),
  );
}

export function createSignOutMemberWrite(memberSignedOut: EventDef<MemberSignedOutPayload>) {
  return defineWriteHandler({
    name: "signOutMember",
    schema: z.object({ userId: z.string() }),
    access: { roles: ["SystemAdmin", ...access.admin] },
    systemScope: true,
    description:
      "Ends all sessions of a member in the caller's own tenant; the person stays a member and signs in again, and their personal access tokens stay valid. Applies to the session tenant only, there is no cross-tenant path, also for SystemAdmins. Nobody signs themselves out here, and admins cannot sign out anyone holding a role above their own.",
    agent: { risk: "high" },
    handler: async (event, ctx) => {
      const isSystemAdmin = mayOverrideTenant(event.user);
      // Passing false for the SystemAdmin flag pins the target to the session tenant and keeps
      // the self-block for everyone; only the rank check below is skipped for SystemAdmins.
      const targetTenantId = resolveTargetTenant(
        event.user,
        event.payload,
        false,
        cannotSignOutSelfFailure(),
      );
      if (typeof targetTenantId !== "string") return targetTenantId;
      const db = ctx.systemDb.assertTenantMatch(event.user.tenantId);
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

      // revokeMemberSessions is a no-op without sessions; here that would report a sign-out that
      // never happened.
      if (!ctx.registry.getWriteHandler(REVOKE_ALL_SESSIONS_QN)) return sessionsNotMountedFailure();
      const revokeFailure = await revokeMemberSessions(ctx, targetTenantId, event.payload.userId);
      if (revokeFailure !== undefined) return revokeFailure;

      // The session revoke is appended by the system user on the SYSTEM stream; this event is the
      // audit entry that names the acting admin. Keyed by the person, so repeated sign-outs
      // append to one stream without a version check.
      await emitEvent(ctx, memberSignedOut, {
        aggregateId: event.payload.userId,
        aggregateType: MEMBER_SIGNED_OUT_AGGREGATE_TYPE,
        payload: { userId: event.payload.userId, tenantId: targetTenantId },
        blindAppendReason: "audit-only stream, one entry per sign-out",
      });

      return {
        isSuccess: true as const,
        data: { userId: event.payload.userId, tenantId: targetTenantId },
      };
    },
  });
}
