import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler, type Registry } from "@cosmicdrift/kumiko-framework/engine";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import * as z from "zod";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { collectedMailOfCurrentTenant } from "../collected-mail-schedule.ts";
import { EMAIL_CHANNEL_NAME } from "../constants.ts";
import { type NotificationPolicyRow, selectNotificationPolicies } from "../db/queries/policies.ts";
import { type NotificationPreferenceRow, STANDING_CHOICE } from "../db/queries/preferences.ts";
import { readOwnMemberships, resolvePersonNames, setterOf } from "../member-settings-data.ts";
import {
  catalogCategories,
  categoryTeamDefault,
  effectiveCategoryMode,
  hasEmailChannel,
  hasOwnCategoryChoice,
  ownCategoryMode,
} from "../notification-settings-view.ts";
import { notificationPreferencesTable } from "../tables.ts";
import type {
  TeamNotificationSettingsResult,
  TeamSettingsCategory,
  TeamSettingsPerson,
} from "../web/settings-types.ts";

const MAX_NAMED_PEOPLE = 100;

type CategoryInfo = ReturnType<typeof catalogCategories>[number];
type CategoryModeView = Omit<Parameters<typeof effectiveCategoryMode>[0], "rows">;

function deviatingPeopleOf(args: {
  readonly registry: Registry;
  readonly info: CategoryInfo;
  readonly teamMode: TeamSettingsCategory["defaultMode"];
  readonly rowsByMember: ReadonlyMap<string, readonly NotificationPreferenceRow[]>;
  readonly view: CategoryModeView;
}): Omit<TeamSettingsPerson, "displayName">[] {
  const { registry, info, teamMode, rowsByMember, view } = args;
  const deviating: Omit<TeamSettingsPerson, "displayName">[] = [];
  for (const userId of [...rowsByMember.keys()].sort(compareByCodepoint)) {
    const userRows = rowsByMember.get(userId) ?? [];
    if (!hasOwnCategoryChoice(registry, info, userRows, EMAIL_CHANNEL_NAME)) continue;
    const effectiveMode = effectiveCategoryMode({ ...view, rows: userRows });
    const own = ownCategoryMode(userRows, info.category, EMAIL_CHANNEL_NAME);
    if ((own ?? effectiveMode) === teamMode) continue;
    deviating.push({ userId, ownMode: own ?? effectiveMode, effectiveMode });
  }
  return deviating;
}

export const createTeamNotificationSettingsQuery = (collectedMailHours: readonly number[]) =>
  defineQueryHandler({
    name: "team-notification-settings",
    schema: z.object({}),
    access: { roles: access.admin },
    rateLimit: {
      disabled: true,
      reason:
        "admin-only read of the own tenant's team settings, hit when the team settings screen " +
        "opens; the L1 IP limit still applies",
    },
    description:
      "Returns, for the admin's own tenant, the team default of every notice and alarm category on the mail channel, whether it is locked, how many members there are and who chose something else themselves (name and value, at most 100 names plus the total); use it to draw the team settings screen.",
    systemScope: true,
    handler: async (query, ctx): Promise<TeamNotificationSettingsResult> => {
      // scopedTo only accepts the handler's own tenant, so another tenant cannot be asked for.
      const { tenantId, id: userId } = query.user;
      const memberships = await readOwnMemberships(ctx.systemDb, userId);
      const tenantName =
        memberships.find((membership) => membership.tenantId === tenantId)?.tenantName ?? tenantId;
      const db = ctx.systemDb.scopedTo(tenantId);
      const policies = await selectNotificationPolicies(db, tenantId);
      const members = await selectMany<{ userId: string }>(db, tenantMembershipsTable, {
        tenantId,
      });
      const memberIds = new Set(members.map((member) => member.userId));
      const rows = await selectMany<NotificationPreferenceRow>(db, notificationPreferencesTable, {
        tenantId,
        channel: [EMAIL_CHANNEL_NAME, "*"],
        ...STANDING_CHOICE,
      });
      const rowsByMember = new Map<string, NotificationPreferenceRow[]>();
      for (const row of rows) {
        if (!memberIds.has(row.userId)) continue;
        rowsByMember.set(row.userId, [...(rowsByMember.get(row.userId) ?? []), row]);
      }

      const found: {
        category: string;
        kind: "notice" | "alarm";
        defaultMode: TeamSettingsCategory["defaultMode"];
        info: ReturnType<typeof catalogCategories>[number];
        policy: NotificationPolicyRow | undefined;
        deviating: Omit<TeamSettingsPerson, "displayName">[];
      }[] = [];
      for (const info of catalogCategories(ctx.registry)) {
        if (info.kind !== "notice" && info.kind !== "alarm") continue;
        if (!hasEmailChannel(info)) continue;
        const policy = categoryTeamDefault(info, EMAIL_CHANNEL_NAME, policies);
        const view = { registry: ctx.registry, info, policies, channel: EMAIL_CHANNEL_NAME };
        // What applies to someone who never chose: the team default, else the catalog default.
        const teamMode = effectiveCategoryMode({ ...view, rows: [] });
        const deviating = deviatingPeopleOf({
          registry: ctx.registry,
          info,
          teamMode,
          rowsByMember,
          view,
        });
        // What the catalog alone would do, shown when no team default exists.
        const defaultMode = effectiveCategoryMode({ ...view, policies: [], rows: [] });
        found.push({
          category: info.category,
          kind: info.kind,
          defaultMode,
          info,
          policy,
          deviating,
        });
      }

      const named = found.flatMap((item) => item.deviating.slice(0, MAX_NAMED_PEOPLE));
      const names = await resolvePersonNames(db, [
        ...named.map((person) => person.userId),
        ...found.map((item) => item.policy?.setByUserId ?? null),
      ]);
      const categories = found.map((item): TeamSettingsCategory => {
        const people = item.deviating.slice(0, MAX_NAMED_PEOPLE).flatMap((person) => {
          const name = names.get(person.userId);
          return name?.kind === "person" ? [{ ...person, displayName: name.displayName }] : [];
        });
        return {
          category: item.category,
          kind: item.kind,
          defaultMode: item.defaultMode,
          labelKey: `delivery.category.${item.category}.label`,
          hintKey: `delivery.category.${item.category}.hint`,
          whenUnreadPossible: item.info.whenUnreadChannels.includes(EMAIL_CHANNEL_NAME),
          collectedPossible: item.info.collectedChannels.includes(EMAIL_CHANNEL_NAME),
          policy:
            item.policy === undefined
              ? null
              : {
                  mode: item.policy.mode,
                  locked: item.policy.locked,
                  setBy: setterOf(names, item.policy.setByUserId),
                },
          deviating: { total: item.deviating.length, people },
        };
      });
      // A variable, not a literal: the screen types learn `collectedMail` in a separate step.
      const result = {
        tenantId,
        tenantName,
        memberCount: members.length,
        categories,
        collectedMail: collectedMailOfCurrentTenant(ctx.tz, collectedMailHours),
      };
      return result;
    },
  });
