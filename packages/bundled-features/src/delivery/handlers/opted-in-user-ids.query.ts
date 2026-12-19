import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { type NotificationPreferenceRow, STANDING_CHOICE } from "../db/queries/preferences.ts";
import { catalogEntryOf, preferenceTypeNamesFor } from "../notification-catalog.ts";
import { currentNotificationType, notificationTypeNames } from "../notification-type-aliases.ts";
import { collapsePreferenceRows } from "../preference-rows.ts";
import { notificationPreferencesTable } from "../tables.ts";

export const optedInUserIdsQuery = defineQueryHandler({
  name: "opted-in-user-ids",
  schema: z
    .object({
      notificationType: z
        .string()
        .min(1)
        .refine((type) => type !== "*", { message: "a wildcard is not a notification type" }),
      channel: z.string().min(1),
    })
    .strict(),
  access: { roles: [SYSTEM_ROLE] },
  agent: { expose: false },
  description:
    "Job-only: returns the ids of the calling tenant's members who explicitly switched this notification type, or the category it belongs to, on for exactly this channel (a preference row with enabled = true), so a job sending an opt-in notification such as a daily digest addresses only the members who ordered it.",
  systemScope: true,
  handler: async (query, ctx) => {
    const db = ctx.systemDb.scopedTo(query.user.tenantId);
    const { channel } = query.payload;
    const notificationType = currentNotificationType(ctx.registry, query.payload.notificationType);

    const rows = await selectMany<NotificationPreferenceRow>(db, notificationPreferencesTable, {
      tenantId: query.user.tenantId,
      channel,
      notificationType: {
        in: [
          ...preferenceTypeNamesFor(
            notificationTypeNames(ctx.registry, notificationType),
            catalogEntryOf(ctx.registry, notificationType),
          ),
        ],
      },
      ...STANDING_CHOICE,
    });

    const collapsed = collapsePreferenceRows(ctx.registry, rows);
    const isOwnRow = (row: NotificationPreferenceRow) => row.notificationType === notificationType;
    // As at delivery: a choice for this notification wins over one for its whole category.
    const decidedByOwnRow = new Set(collapsed.filter(isOwnRow).map((row) => row.userId));
    const candidateIds = collapsed
      .filter((row) => row.enabled && (isOwnRow(row) || !decidedByOwnRow.has(row.userId)))
      .map((row) => row.userId);
    if (candidateIds.length === 0) return { userIds: [] };

    // Removed members keep their preference rows; only live memberships may receive tenant data.
    const memberships = await selectMany<{ userId: string }>(db, tenantMembershipsTable, {
      tenantId: query.user.tenantId,
      userId: { in: candidateIds },
    });
    return { userIds: memberships.map((membership) => membership.userId).sort() };
  },
});
