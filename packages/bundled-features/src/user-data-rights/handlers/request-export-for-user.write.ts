import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { USER_STATUS, userTable } from "../../user/index.ts";
import { denyIfTargetBeyondAdminReach } from "../lib/deny-if-target-beyond-admin-reach.ts";
import { queueExportJob } from "../lib/queue-export-job.ts";

const REQUEST_EXPORT_FOR_USER_REASON =
  "export jobs are keyed by userId across all of the subject's tenant memberships, not the admin's current tenant; " +
  "the target's memberships and roles are read across tenants via crossTenantReads to check them against the admin's reach";

// POST /api/user/request-export-for-user — GDPR Art. 15 and 20 on behalf of a member.
//
// For apps that switch the self-service privacy center off. The job, its download link and its
// mail belong to the data subject, never to the admin: the admin only gets the job id back, the
// magic-link token is minted by the worker and mailed to the subject. The admin is the actor of
// the `export-job.created` event (createdBy), so the audit trail shows who asked.
export const requestExportForUserWrite = defineWriteHandler({
  name: "request-export-for-user",
  schema: z.object({ userId: z.string().uuid() }),
  access: { roles: access.admin },
  description:
    "Queues a GDPR Art. 15 and 20 data export for a member of the admin's tenant; the download link is mailed to that member, never to the admin, and the admin is recorded as the requester.",
  escapeHatch: {
    grants: ["crossTenantReads", "unsafeRaw"],
    reason: REQUEST_EXPORT_FOR_USER_REASON,
  },
  handler: async (event, ctx) => {
    const targetUserId = event.payload.userId;

    const outside = await denyIfTargetBeyondAdminReach(
      ctx.crossTenantReads,
      event.user,
      targetUserId,
      ctx.registry.features.has("user"),
    );
    if (outside) return outside;

    const userRow = await ctx.db.global(userTable).fetchOne<{ status: string }>({
      id: targetUserId,
    });
    if (!userRow) {
      return writeFailure(
        new UnprocessableError("user_not_found", { details: { userId: targetUserId } }),
      );
    }
    if (userRow.status === USER_STATUS.Deleted) {
      return writeFailure(
        new UnprocessableError("user_not_in_active_state", {
          details: { currentStatus: userRow.status },
        }),
      );
    }

    return queueExportJob(ctx, event.user, targetUserId);
  },
});
