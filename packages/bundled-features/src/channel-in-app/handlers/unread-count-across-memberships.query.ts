import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { activeMembershipsOf } from "../../tenant/index.ts";
import { ACROSS_CROSS_TENANT_REASON, ACROSS_DECRYPT_CONTEXT } from "../across-memberships.ts";
import { inAppMessagesTable } from "../tables.ts";

export const unreadCountAcrossMembershipsQuery = defineQueryHandler({
  name: "unreadCount",
  schema: z.object({}),
  access: {
    openToAll: {
      reason:
        "each signed-in user counts only their own unread in-app messages, in every tenant they are an active member of; the count is filtered by the caller's own userId and their memberships",
    },
  },
  systemScope: true,
  description:
    "Counts the calling user's unread in-app notification messages across all administrations they belong to; use it for an inbox badge.",
  handler: async (query, ctx) => {
    const db = ctx.systemDb.acknowledgeCrossTenant(ACROSS_CROSS_TENANT_REASON);
    const memberships = await activeMembershipsOf(db, query.user.id, ACROSS_DECRYPT_CONTEXT);
    const tenantIds = memberships.map((membership) => membership.tenantId);
    if (tenantIds.length === 0) return { count: 0 };
    const [countRow] = await db.aggregate(
      inAppMessagesTable,
      { measure: { fn: "count" } },
      { userId: query.user.id, tenantId: { in: tenantIds }, isRead: false },
    );
    return { count: countRow?.value ?? 0 };
  },
});
