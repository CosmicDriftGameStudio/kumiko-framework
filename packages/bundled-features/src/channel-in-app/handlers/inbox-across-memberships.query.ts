import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { activeMembershipsOf } from "../../tenant/index.ts";
import { ACROSS_CROSS_TENANT_REASON, ACROSS_DECRYPT_CONTEXT } from "../across-memberships.ts";
import { inAppMessagesTable } from "../tables.ts";
import { inboxRowOf, SERIAL_ID_PATTERN } from "./inbox.query.ts";

export const inboxAcrossMembershipsQuery = defineQueryHandler({
  name: "inbox",
  schema: z.object({
    limit: z.number().min(1).max(100).default(50),
    unreadOnly: z.boolean().default(false),
    cursor: z.string().regex(SERIAL_ID_PATTERN).optional(),
  }),
  access: {
    openToAll: {
      reason:
        "each signed-in user reads only their own in-app messages, in every tenant they are an active member of; rows are filtered by the caller's own userId and tenants come from their memberships",
    },
  },
  systemScope: true,
  description:
    "Lists the calling user's own in-app notification messages newest-first across all administrations they belong to, each row naming its tenant (tenantId, tenantName), with a parsed navigation target, optionally only the unread ones. Pass the returned nextCursor as cursor for the next page; total counts all matching messages.",
  handler: async (query, ctx) => {
    const db = ctx.systemDb.acknowledgeCrossTenant(ACROSS_CROSS_TENANT_REASON);
    const memberships = await activeMembershipsOf(db, query.user.id, ACROSS_DECRYPT_CONTEXT);
    const tenantIds = memberships.map((membership) => membership.tenantId);
    if (tenantIds.length === 0) return { rows: [], nextCursor: null, total: 0 };
    const { limit, unreadOnly, cursor } = query.payload;
    const own: Record<string, unknown> = {
      userId: query.user.id,
      tenantId: { in: tenantIds },
    };
    if (unreadOnly) own["isRead"] = false;
    const pageWhere = cursor === undefined ? own : { ...own, id: { lt: Number(cursor) } };
    const fetched = await selectMany(db, inAppMessagesTable, pageWhere, {
      limit: limit + 1,
      orderBy: { col: "id", direction: "desc" },
    });
    const page = fetched.slice(0, limit);
    const lastRow = page[page.length - 1];
    const nextCursor = fetched.length > limit && lastRow ? String(lastRow["id"]) : null;
    const [totalRow] = await db.aggregate(inAppMessagesTable, { measure: { fn: "count" } }, own);
    const nameOf = new Map(memberships.map((m) => [m.tenantId, m.tenantName]));
    const rows = await Promise.all(
      page.map(async (row) => ({
        ...(await inboxRowOf(row)),
        tenantName: nameOf.get(String(row["tenantId"])) ?? null,
      })),
    );
    return { rows, nextCursor, total: totalRow?.value ?? 0 };
  },
});
