import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import type {
  NotificationSettingsResult,
  SettingsCategory,
  SettingsChannelState,
} from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import { type NotificationPreferenceRow, STANDING_CHOICE } from "../db/queries/preferences.ts";
import {
  readOwnMemberships,
  readPoliciesByTenant,
  resolvePersonNames,
  setterOf,
} from "../member-settings-data.ts";
import {
  catalogCategories,
  categoryTeamDefault,
  effectiveCategoryMode,
  hasChoiceBeyondInApp,
  hasOwnCategoryChoice,
  ownCategoryMode,
} from "../notification-settings-view.ts";
import { notificationPreferencesTable } from "../tables.ts";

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
    const memberships = await readOwnMemberships(ctx.systemDb, userId);
    const tenantIds = memberships.map((membership) => membership.tenantId);
    const policiesByTenant = await readPoliciesByTenant(ctx.systemDb, tenantIds);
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

    const categories: SettingsCategory[] = [];
    const always: NotificationSettingsResult["always"][number][] = [];
    for (const info of catalogCategories(ctx.registry)) {
      const labelKey = `delivery.category.${info.category}.label`;
      const hintKey = `delivery.category.${info.category}.hint`;
      if (info.kind === "security") {
        always.push({ category: info.category, labelKey, hintKey });
        continue;
      }
      const adjustable =
        info.kind === "alarm" || info.kind === "notice" || info.kind === "marketing";
      if (adjustable && hasChoiceBeyondInApp(info)) {
        categories.push({
          category: info.category,
          kind: info.kind,
          labelKey,
          hintKey,
          channels: info.channels,
          whenUnreadChannels: info.whenUnreadChannels,
          rings: info.rings,
          perTenant: memberships.map(({ tenantId }) => {
            const rows = allRows.filter((row) => row.tenantId === tenantId);
            const policies = policiesByTenant.get(tenantId) ?? [];
            const channels = info.channels.map((channel): SettingsChannelState => {
              const policy = categoryTeamDefault(info, channel, policies);
              return {
                channel,
                own: ownCategoryMode(rows, info.category, channel),
                hasOwnChoice: hasOwnCategoryChoice(ctx.registry, info, rows, channel),
                effective: effectiveCategoryMode({
                  registry: ctx.registry,
                  info,
                  rows,
                  policies,
                  channel,
                }),
                teamDefault: policy?.mode ?? null,
                locked: policy?.locked === true,
                lockedBy: policy === undefined ? null : setterOf(names, policy.setByUserId),
              };
            });
            return { tenantId, channels };
          }),
        });
      }
    }
    return {
      currentTenantId,
      tenants: memberships.map(({ tenantId, tenantName }) => ({ tenantId, tenantName })),
      categories,
      always,
    };
  },
});
