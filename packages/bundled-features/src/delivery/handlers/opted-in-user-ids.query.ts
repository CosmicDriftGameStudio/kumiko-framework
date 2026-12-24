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
  isMemberEntry,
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

async function membersWithEnabledRow(
  registry: Registry,
  db: TenantDb,
  tenantId: TenantId,
  notificationType: string,
  channelName: string,
  entry: NotificationCatalogEntry | undefined,
): Promise<readonly string[]> {
  // The settings page stores a choice per category, so for a catalog notification that row is one too.
  const names = notificationTypeNames(registry, notificationType);
  const chosenTypes = preferenceTypeNamesFor([notificationType], entry);
  const rows = await selectMany<NotificationPreferenceRow>(db, notificationPreferencesTable, {
    tenantId,
    channel: channelName,
    notificationType: { in: [...preferenceTypeNamesFor(names, entry)] },
    ...STANDING_CHOICE,
  });

  const userIds = collapsePreferenceRows(registry, rows)
    .filter((row) => chosenTypes.includes(row.notificationType) && row.enabled === true)
    .map((row) => row.userId);
  const candidateIds = [...new Set(userIds)];
  if (candidateIds.length === 0) return [];

  // Removed members keep their preference rows; only live memberships may receive tenant data.
  const memberships = await selectMany<{ userId: string }>(db, tenantMembershipsTable, {
    tenantId,
    userId: { in: candidateIds },
  });
  return memberships.map((membership) => membership.userId).sort();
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
      explicitOptInOnly: z.boolean().optional(),
    })
    .strict(),
  access: { roles: [SYSTEM_ROLE] },
  agent: { expose: false },
  description:
    "Job-only: returns the ids of the calling tenant's members who get this notification on exactly this channel. A notification with a catalog entry follows the settings page: the person's own choice for it or its category, else the team default, so members who never chose anything can be listed. Pass explicitOptInOnly to get only members who explicitly switched on the notification or its category, as a job sending an ordered digest or advertising needs. Without a catalog entry only an enabled row for exactly this type ever counts. A notification addressed to operators or to a mail address has no member recipients, so the list is empty.",
  systemScope: true,
  handler: async (query, ctx) => {
    const db = ctx.systemDb.scopedTo(query.user.tenantId);
    const { channel } = query.payload;
    const notificationType = currentNotificationType(ctx.registry, query.payload.notificationType);

    const { tenantId } = query.user;
    const entry = catalogEntryOf(ctx.registry, notificationType);
    if (entry === undefined) {
      return {
        userIds: await membersWithEnabledRow(
          ctx.registry,
          db,
          tenantId,
          notificationType,
          channel,
          entry,
        ),
      };
    }
    if (!isMemberEntry(entry)) return { userIds: [] };
    if (!isChannelAllowedByCatalog(entry, channel)) return { userIds: [] };
    const receiving = await membersReceiving(
      ctx.registry,
      db,
      tenantId,
      entry,
      notificationType,
      channel,
    );
    if (query.payload.explicitOptInOnly !== true) return { userIds: receiving };
    const ordered = new Set(
      await membersWithEnabledRow(ctx.registry, db, tenantId, notificationType, channel, entry),
    );
    return { userIds: receiving.filter((userId) => ordered.has(userId)) };
  },
});
