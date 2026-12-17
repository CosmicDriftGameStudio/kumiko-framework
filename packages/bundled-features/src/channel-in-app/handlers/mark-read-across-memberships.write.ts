import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { activeMembershipsOf } from "../../tenant/index.ts";
import { ACROSS_CROSS_TENANT_REASON, ACROSS_DECRYPT_CONTEXT } from "../across-memberships.ts";
import { inAppMessagesTable } from "../tables.ts";

export const markReadAcrossMembershipsWrite = defineWriteHandler({
  name: "markRead",
  schema: z.object({ id: z.number().int() }),
  access: {
    openToAll: {
      reason:
        "each signed-in user marks only their own in-app message as read, in any tenant they are an active member of; the update requires the id, the caller's own userId and one of their membership tenants, otherwise it fails not-found",
    },
  },
  systemScope: true,
  description:
    "Marks one in-app message of the calling user as read by its numeric id, in any administration they belong to, failing with not-found when no such message belongs to the caller; use it when a user opens a single notification.",
  handler: async (event, ctx) => {
    const db = ctx.systemDb.acknowledgeCrossTenant(ACROSS_CROSS_TENANT_REASON);
    const memberships = await activeMembershipsOf(db, event.user.id, ACROSS_DECRYPT_CONTEXT);
    const tenantIds = memberships.map((membership) => membership.tenantId);
    const rows =
      tenantIds.length === 0
        ? []
        : await updateMany<{ id: number }>(
            db,
            inAppMessagesTable,
            { isRead: true, readAt: Temporal.Now.instant() },
            { id: event.payload.id, userId: event.user.id, tenantId: { in: tenantIds } },
          );
    if (rows.length === 0) {
      return writeFailure(new NotFoundError("inAppMessage", event.payload.id));
    }
    return { isSuccess: true, data: { id: rows[0]?.id } };
  },
});
