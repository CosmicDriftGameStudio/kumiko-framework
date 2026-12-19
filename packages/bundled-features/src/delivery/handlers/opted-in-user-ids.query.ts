import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  defineQueryHandler,
  type NotificationCatalogEntry,
  type Registry,
  SYSTEM_ROLE,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { collectedMailHoursOf } from "../collected-mail-hours.ts";
import { selectPoliciesForMembers } from "../db/queries/policies.ts";
import { type NotificationPreferenceRow, STANDING_CHOICE } from "../db/queries/preferences.ts";
import {
  catalogEntryOf,
  catalogPreferenceVerdict,
  isChannelAllowedByCatalog,
  isEntryReachableWithRoles,
  preferenceTypeNamesFor,
} from "../notification-catalog.ts";
import { currentNotificationType, notificationTypeNames } from "../notification-type-aliases.ts";
import { collapsePreferenceRows } from "../preference-rows.ts";
import { notificationPreferencesTable } from "../tables.ts";

// The same rule as delivery, so nobody whose settings page says "by email" is left off the list: own
// choice for the notification or its category, else the team default. Whoever the page shows no switch
// because of recipientRoles is not listed either: that person could not switch the mail off.
async function membersReceiving(
  registry: Registry,
  db: TenantDb,
  tenantId: TenantId,
  entry: NotificationCatalogEntry,
  notificationType: string,
  channelName: string,
): Promise<readonly string[]> {
  const names = notificationTypeNames(registry, notificationType);
  const memberships = await selectMany<{ userId: string; roles: string }>(
    db,
    tenantMembershipsTable,
    { tenantId },
  );
  const memberIds = memberships
    .filter((membership) => isEntryReachableWithRoles(entry, parseRoles(membership.roles)))
    .map((membership) => membership.userId)
    .sort();
  const rows = await selectMany<NotificationPreferenceRow>(db, notificationPreferencesTable, {
    tenantId,
    channel: [channelName, "*"],
    notificationType: ["*", ...preferenceTypeNamesFor(names, entry)],
    ...STANDING_CHOICE,
  });
  const rowsByMember = Map.groupBy(rows, (row) => row.userId);
  const policiesByMember = await selectPoliciesForMembers(db, tenantId, memberIds);
  return memberIds.filter(
    (userId) =>
      catalogPreferenceVerdict({
        entry,
        rows: rowsByMember.get(userId) ?? [],
        policies: policiesByMember.get(userId) ?? [],
        names,
        channelName,
        collectedHours: collectedMailHoursOf(registry),
        hasInbox: false,
      }) === "open",
  );
}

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
    "Job-only: returns the ids of the calling tenant's members who get this notification on exactly this channel, so a job sending an opt-in notification such as a daily digest addresses only the members who ordered it. A notification with a catalog entry follows the settings page: the person's own choice for it or its category, else the team default. Without a catalog entry only an explicitly enabled row for exactly this type counts.",
  systemScope: true,
  handler: async (query, ctx) => {
    const db = ctx.systemDb.scopedTo(query.user.tenantId);
    const { channel } = query.payload;
    const notificationType = currentNotificationType(ctx.registry, query.payload.notificationType);

    const entry = catalogEntryOf(ctx.registry, notificationType);
    if (entry !== undefined) {
      if (!isChannelAllowedByCatalog(entry, channel)) return { userIds: [] };
      return {
        userIds: await membersReceiving(
          ctx.registry,
          db,
          query.user.tenantId,
          entry,
          notificationType,
          channel,
        ),
      };
    }

    const rows = await selectMany<NotificationPreferenceRow>(db, notificationPreferencesTable, {
      tenantId: query.user.tenantId,
      channel,
      notificationType: { in: [...notificationTypeNames(ctx.registry, notificationType)] },
      ...STANDING_CHOICE,
    });

    const userIds = collapsePreferenceRows(ctx.registry, rows)
      .filter((row) => row.notificationType === notificationType && row.enabled === true)
      .map((row) => row.userId);
    const candidateIds = [...new Set(userIds)];
    if (candidateIds.length === 0) return { userIds: [] };

    // Removed members keep their preference rows; only live memberships may receive tenant data.
    const memberships = await selectMany<{ userId: string }>(db, tenantMembershipsTable, {
      tenantId: query.user.tenantId,
      userId: { in: candidateIds },
    });
    return { userIds: memberships.map((membership) => membership.userId).sort() };
  },
});
