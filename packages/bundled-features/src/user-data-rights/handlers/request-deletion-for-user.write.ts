import {
  access,
  defineWriteHandler,
  type EventDef,
  emitEvent,
} from "@cosmicdrift/kumiko-framework/engine";
import { writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import { USER_STATUS } from "../../user/index.ts";
import {
  DELETION_REQUEST_AGGREGATE_TYPE,
  type DeletionRequestedForUserPayload,
} from "../events.ts";
import { denyIfMemberOfOtherTenants } from "../lib/deny-if-member-of-other-tenants.ts";
import { denyIfRestrictedMember } from "../lib/deny-if-restricted-member.ts";
import {
  resolveAdminReachOverUser,
  TARGET_USER_IN_OTHER_TENANTS,
} from "../lib/deny-if-target-beyond-admin-reach.ts";
import {
  armDeletion,
  type DeletionRequestedMailOptions,
  mailCarriesCancelLink,
  notifyDeletionArmed,
} from "./deletion-grace-period.ts";

// POST /api/user/request-deletion-for-user — GDPR Art. 17 on behalf of a member.
//
// For apps that switch the self-service privacy center off. Same grace period, same cancel mail
// to the member as request-deletion (audit event before the mail); the admin is recorded in a deletion-requested-for-user event.
// Deletion is user-wide, so a member of several tenants is refused (member_of_other_tenants), as is a restricted one (restricted_member).
export function createRequestDeletionForUserHandler(
  deletionRequestedForUser: EventDef<DeletionRequestedForUserPayload>,
  opts: DeletionRequestedMailOptions = {},
) {
  return defineWriteHandler({
    name: "request-deletion-for-user",
    schema: z.object({ userId: z.string().uuid() }),
    access: { roles: access.admin },
    escapeHatch: {
      grants: ["crossTenantReads", "unsafeRaw"],
      reason:
        "resolveDeletionGracePeriod reads the compliance profiles of every tenant of the target and " +
        "startDeletionGracePeriod appends the user lifecycle event on the SYSTEM_TENANT_ID user " +
        "stream; the target's memberships and roles are read across tenants via crossTenantReads to check " +
        "them against the admin's reach; the target's sessions and access tokens are revoked on the unscoped db.",
    },
    description:
      "Starts the GDPR Art. 17 deletion of a member of the admin's tenant by arming the grace period, mailing that member the cancel link and, when the app configures that link, ending all their sessions and access tokens at once; refused for a member of other tenants, and the admin is recorded as the requester.",
    agent: { risk: "high" },
    handler: async (event, ctx) => {
      const targetUserId = event.payload.userId;

      // Reach first: the member_of_other_tenants answer reveals a second membership, which an admin
      // may only learn about a target within reach. Only that denial falls through to it.
      const reach = await resolveAdminReachOverUser(
        ctx.crossTenantReads,
        event.user,
        targetUserId,
        ctx.registry.features.has("user"),
      );
      if (reach.kind === "beyond-reach" && reach.reason !== TARGET_USER_IN_OTHER_TENANTS) {
        return reach.denial;
      }

      const otherTenants = await denyIfMemberOfOtherTenants(
        ctx.crossTenantReads,
        event.user,
        targetUserId,
      );
      if (otherTenants) return otherTenants;
      if (reach.kind === "beyond-reach") return reach.denial;

      const restricted = await denyIfRestrictedMember(ctx, targetUserId);
      if (restricted) return restricted;

      const target = { userId: targetUserId, tenantId: event.user.tenantId };
      const res = await armDeletion(ctx, target);
      if (!res.ok) return writeFailure(res.error);
      // The mailed link stays the way back; without one the open session is, so it stays.
      if (mailCarriesCancelLink(opts)) {
        await revokeAllUserCredentials(ctx.registry, ctx.db.unsafeRawAllTenants(), targetUserId, {
          redis: ctx.services.redis,
          afterCommit: ctx.lifecycle.afterCommit,
        });
      }

      const gracePeriodEnd = res.gracePeriodEnd.toString();
      await emitEvent(ctx, deletionRequestedForUser, {
        aggregateId: generateId(),
        aggregateType: DELETION_REQUEST_AGGREGATE_TYPE,
        payload: {
          userId: targetUserId,
          requestedBy: event.user.id,
          tenantId: event.user.tenantId,
          gracePeriodEnd,
        },
        expectedVersion: 0,
      });
      await notifyDeletionArmed(
        ctx,
        opts,
        { ...target, logLabel: "request-deletion-for-user" },
        res,
      );

      return {
        isSuccess: true as const,
        data: {
          userId: targetUserId,
          status: USER_STATUS.DeletionRequested,
          gracePeriodEnd,
        },
      };
    },
  });
}
