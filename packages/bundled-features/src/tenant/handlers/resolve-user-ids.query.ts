import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { tenantMembershipsTable } from "../membership-table.ts";

// Cross-feature query: resolve user IDs by tenantId or userId.
// Other features (delivery, jobs, etc.) use this to get user lists
// without knowing about membership internals.
export const resolveUserIdsQuery = defineQueryHandler({
  name: "resolveUserIds",
  schema: z.object({
    tenantId: z.string().optional(),
    userId: z.string().optional(),
    // With tenantId: only members holding at least one of these roles.
    roles: z.array(z.string()).min(1).optional(),
  }),
  access: { roles: [SYSTEM_ROLE] },
  systemScope: true,
  agent: { expose: false },
  handler: async (query, ctx) => {
    const { systemDb } = ctx;
    const db = systemDb.acknowledgeCrossTenant("cross-feature lookup by arbitrary tenantId/userId");
    const { tenantId, userId, roles } = query.payload;

    if (tenantId !== undefined) {
      const rows = await selectMany<{ userId: number; roles: unknown }>(
        db,
        tenantMembershipsTable,
        { tenantId },
      );
      if (roles === undefined) return rows.map((r) => r.userId);
      // ponytail: filters one tenant's memberships in memory; the roles column is serialized
      // text, so parsing it is safer than matching its encoding in SQL.
      return rows
        .filter((row) => parseRoles(row.roles).some((role) => roles.includes(role)))
        .map((row) => row.userId);
    }

    if (userId !== undefined) {
      const rows = await selectMany(db, tenantMembershipsTable, { userId });
      return rows.length > 0 ? [userId] : [];
    }

    return [];
  },
});
