import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { activeMembershipsOf } from "../../tenant/index.ts";
import { ACROSS_CROSS_TENANT_REASON, ACROSS_DECRYPT_CONTEXT } from "../across-memberships.ts";
import { inAppMessagesTable } from "../tables.ts";

export const markAllReadAcrossMembershipsWrite = defineWriteHandler({
  name: "markAllRead",
  schema: z.object({}),
  access: {
    openToAll: {
      reason:
        "each signed-in user marks only their own unread in-app messages as read, in every tenant they are an active member of; the update is filtered by the caller's own userId and their memberships",
    },
  },
  systemScope: true,
  description:
    "Marks every unread in-app message of the calling user as read in all administrations they belong to and returns how many rows were touched; use it for a mark-all-as-read action.",
  handler: async (event, ctx) => {
    const db = ctx.systemDb.acknowledgeCrossTenant(ACROSS_CROSS_TENANT_REASON);
    const memberships = await activeMembershipsOf(db, event.user.id, ACROSS_DECRYPT_CONTEXT);
    const tenantIds = memberships.map((membership) => membership.tenantId);
    if (tenantIds.length === 0) return { isSuccess: true, data: { marked: 0 } };
    const rows = await updateMany(
      db,
      inAppMessagesTable,
      { isRead: true, readAt: Temporal.Now.instant() },
      { userId: event.user.id, isRead: false, tenantId: { in: tenantIds } },
    );
    return { isSuccess: true, data: { marked: rows.length } };
  },
});
