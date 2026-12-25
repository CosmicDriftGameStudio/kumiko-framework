import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler, hasAccess } from "@cosmicdrift/kumiko-framework/engine";
import type {
  NotificationSettingsResult,
  SettingsCategory,
  SettingsChannelState,
} from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import { isTeamLeader } from "../absence-members.ts";
import { mailAddressHash } from "../address-block.ts";
import { collectionScheduleOf } from "../collected-mail-hours.ts";
import { collectedMailByTenant } from "../collected-mail-schedule.ts";
import { EMAIL_CHANNEL_NAME } from "../constants.ts";
import { type NotificationPreferenceRow, STANDING_CHOICE } from "../db/queries/preferences.ts";
import { appHasInbox } from "../delivery-channels.ts";
import {
  readPoliciesAndRolesByTenant,
  readRecipientTenants,
  resolvePersonNames,
  setterOf,
} from "../member-settings-data.ts";
import { isEntryReachableWithRoles, isSettingsEntryFor } from "../notification-catalog.ts";
import {
  catalogCategories,
  categoryTeamDefault,
  effectiveCategoryMode,
  hasChoiceBeyondInApp,
  hasOwnCategoryChoice,
  isPartlyOn,
  ownCategoryMode,
} from "../notification-settings-view.ts";
import { readOwnEmail } from "../own-address.ts";
import { quietHoursZone, readQuietHours } from "../quiet-hours.ts";
import { notificationAddressBlocksTable, notificationPreferencesTable } from "../tables.ts";

export const notificationSettingsQuery = defineQueryHandler({
  name: "notification-settings",
  schema: z.object({}),
  access: {
    openToAll: {
      reason:
        "each signed-in user reads only their own notification settings; the userId comes from " +
        "the session and the tenants from that person's own membership rows",
    },
  },
  rateLimit: {
    disabled: true,
    reason:
      "self-scoped read of the caller's own settings, hit when the settings screen opens; " +
      "a per-tenant bucket would throttle the whole tenant, the L1 IP limit still applies",
  },
  description:
    "Returns the calling user's notification settings per category and channel for every tenant they belong to: own choice, effective value, team default, whether it is locked and by whom; use it to draw the settings screen.",
  systemScope: true,
  handler: async (query, ctx): Promise<NotificationSettingsResult> => {
    const { id: userId, tenantId: currentTenantId } = query.user;
    const memberships = await readRecipientTenants(ctx.systemDb, ctx.registry, userId, ctx.locale);
    const tenantIds = memberships.map((membership) => membership.tenantId);
    const { policiesByTenant, rolesByTenant } = await readPoliciesAndRolesByTenant(
      ctx.systemDb,
      tenantIds,
      userId,
    );
    const prefDb = ctx.systemDb.acknowledgeCrossTenant(
      "reads the signed-in person's own preference rows in each of their own tenants",
    );
    const allRows = await selectMany<NotificationPreferenceRow & { tenantId: string }>(
      prefDb,
      notificationPreferencesTable,
      { userId, tenantId: tenantIds, ...STANDING_CHOICE },
    );
    const setterIds = [...policiesByTenant.values()].flatMap((policies) =>
      policies.map((row) => row.setByUserId),
    );
    const names = await resolvePersonNames(prefDb, setterIds);

    const ownAddressHash = await readOwnAddressHash(prefDb, userId);
    const blockedTenants = new Set(
      ownAddressHash === undefined
        ? []
        : (
            await selectMany<{ tenantId: string }>(prefDb, notificationAddressBlocksTable, {
              tenantId: tenantIds,
              active: true,
              addressHash: ownAddressHash,
            })
          ).map((block) => block.tenantId),
    );

    const quietHours = (await readQuietHours(prefDb, userId))?.quietHours ?? null;
    const quietZone = await quietHoursZone(prefDb, ctx.registry, userId, () => ctx.tz.tenant);

    const categories: SettingsCategory[] = [];
    const always: NotificationSettingsResult["always"][number][] = [];
    const isOperator = hasAccess(query.user, { roles: access.systemAdmin });
    for (const info of catalogCategories(ctx.registry, (entry) =>
      isSettingsEntryFor(entry, isOperator),
    )) {
      const labelKey = `delivery.category.${info.category}.label`;
      const hintKey = `delivery.category.${info.category}.hint`;
      const reachableTenants = memberships.filter(({ tenantId }) =>
        info.notifications.some(({ entry }) =>
          isEntryReachableWithRoles(entry, rolesByTenant.get(tenantId) ?? []),
        ),
      );
      if (info.kind === "security") {
        // Sign-in and account mails name no roles and reach a person without any administration too.
        const reachesEveryone = info.notifications.some(({ entry }) =>
          isEntryReachableWithRoles(entry, []),
        );
        if (reachesEveryone || reachableTenants.length > 0) {
          always.push({ category: info.category, labelKey, hintKey });
        }
        continue;
      }
      const adjustable =
        info.kind === "alarm" || info.kind === "notice" || info.kind === "marketing";
      if (!adjustable || !hasChoiceBeyondInApp(info)) continue;
      if (reachableTenants.length === 0) continue;
      categories.push({
        category: info.category,
        kind: info.kind,
        labelKey,
        hintKey,
        channels: info.channels,
        whenUnreadChannels: info.whenUnreadChannels,
        collectedChannels: info.collectedChannels,
        rings: info.rings,
        perTenant: reachableTenants.map(({ tenantId }) => {
          const rows = allRows.filter((row) => row.tenantId === tenantId);
          const policies = policiesByTenant.get(tenantId) ?? [];
          const channels = info.channels.map((channel): SettingsChannelState => {
            const policy = categoryTeamDefault(info, channel, policies);
            const isOwnDefault = policy?.setByUserId === userId;
            // Someone who set a default and no longer administers the tenant cannot change it any
            // more, so it is shown like the default of a removed person. Operators carry their role
            // globally, not in the membership.
            const isFormerOwnDefault =
              isOwnDefault &&
              !isOperator &&
              !isTeamLeader({ roles: rolesByTenant.get(tenantId) ?? [] });
            const view = { registry: ctx.registry, info, rows, policies, channel };
            return {
              channel,
              ...(isPartlyOn(view) && { partlyOn: true }),
              own: ownCategoryMode(rows, info.category, channel),
              hasOwnChoice: hasOwnCategoryChoice(ctx.registry, info, rows, channel),
              effective: effectiveCategoryMode(view),
              teamDefault: policy?.mode ?? null,
              locked: policy?.locked === true,
              lockedBy:
                policy === undefined
                  ? null
                  : setterOf(names, isFormerOwnDefault ? null : policy.setByUserId),
              lockedByYou: isOwnDefault && !isFormerOwnDefault,
            };
          });
          return { tenantId, channels, emailBlocked: blockedTenants.has(tenantId) };
        }),
      });
    }
    return {
      currentTenantId,
      tenants: memberships.map(({ tenantId, tenantName }) => ({ tenantId, tenantName })),
      categories,
      always,
      emailBlockedTenantIds: [...blockedTenants],
      appHasInbox: appHasInbox(ctx.registry),
      quietHours,
      quietHoursTimeZone: quietZone,
      collectedMail: await collectedMailByTenant({
        db: prefDb,
        registry: ctx.registry,
        configResolver: ctx.services.configResolver,
        tz: ctx.tz,
        currentTenantId,
        userId,
        tenantIds,
        collectingTenantIds: new Set(
          categories.flatMap((category) =>
            category.perTenant
              .filter((state) =>
                state.channels.some(
                  (channel) =>
                    channel.channel === EMAIL_CHANNEL_NAME && channel.effective === "collected",
                ),
              )
              .map((state) => state.tenantId),
          ),
        ),
        hours: collectionScheduleOf(ctx.registry),
      }),
    };
  },
});

// Only the signed-in person's own address is hashed, so the block lookup never touches anyone else's data.
async function readOwnAddressHash(
  db: Parameters<typeof selectMany>[0],
  userId: string,
): Promise<string | undefined> {
  const email = await readOwnEmail(db, userId, "delivery:own-address-block");
  return email === undefined ? undefined : mailAddressHash("email", email);
}
