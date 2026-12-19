import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler, type Registry } from "@cosmicdrift/kumiko-framework/engine";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { isInstantCategory, isOn } from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { collectionScheduleOf } from "../collected-mail-hours.ts";
import { collectedMailOfCurrentTenant } from "../collected-mail-schedule.ts";
import { EMAIL_CHANNEL_NAME } from "../constants.ts";
import {
  type NotificationPolicyRow,
  selectAllNotificationPolicies,
} from "../db/queries/policies.ts";
import { type NotificationPreferenceRow, STANDING_CHOICE } from "../db/queries/preferences.ts";
import { readOwnMemberships, resolvePersonNames, setterOf } from "../member-settings-data.ts";
import { isMemberEntry } from "../notification-catalog.ts";
import {
  catalogCategories,
  categoryTeamDefault,
  effectiveCategoryMode,
  hasEmailChannel,
  hasOwnCategoryChoice,
  ownCategoryMode,
} from "../notification-settings-view.ts";
import { resolvePoliciesForRoles } from "../role-default.ts";
import { notificationPreferencesTable } from "../tables.ts";
import { roleCountsOfTenant } from "../team-roles.ts";
import type {
  TeamNotificationSettingsResult,
  TeamSettingsCategory,
  TeamSettingsPerson,
} from "../web/settings-types.ts";

const MAX_NAMED_PEOPLE = 100;

const isForAll = (row: NotificationPolicyRow): boolean => (row.role ?? "") === "";

// A role that lost its last person keeps its stored default, so it stays listed (count 0) until the default is removed.
function rolesWithStoredDefaults(
  heldRoles: ReadonlyMap<string, number>,
  policies: readonly NotificationPolicyRow[],
): ReadonlyMap<string, number> {
  const all = new Map(heldRoles);
  for (const row of policies) {
    const role = row.role ?? "";
    if (role !== "" && !all.has(role)) all.set(role, 0);
  }
  return new Map([...all].sort(([a], [b]) => compareByCodepoint(a, b)));
}

type CategoryInfo = ReturnType<typeof catalogCategories>[number];
type CategoryModeView = Omit<Parameters<typeof effectiveCategoryMode>[0], "rows">;

function deviatingPeopleOf(args: {
  readonly registry: Registry;
  readonly info: CategoryInfo;
  readonly teamMode: TeamSettingsCategory["defaultMode"];
  readonly rowsByMember: ReadonlyMap<string, readonly NotificationPreferenceRow[]>;
  readonly view: CategoryModeView;
  readonly isFixed: boolean;
}): Omit<TeamSettingsPerson, "displayName">[] {
  const { registry, info, teamMode, rowsByMember, view, isFixed } = args;
  const deviating: Omit<TeamSettingsPerson, "displayName">[] = [];
  // On a plain switch every value but "never" is the same "On", also an older stored one.
  const plainSwitch = !isInstantCategory(info);
  const isTeamMode = (mode: TeamSettingsCategory["defaultMode"]): boolean =>
    mode === teamMode || (plainSwitch && isOn(mode) === isOn(teamMode));
  for (const userId of [...rowsByMember.keys()].sort(compareByCodepoint)) {
    const userRows = rowsByMember.get(userId) ?? [];
    if (!hasOwnCategoryChoice(registry, info, userRows, EMAIL_CHANNEL_NAME)) continue;
    const effectiveMode = effectiveCategoryMode({ ...view, rows: userRows });
    const own = ownCategoryMode(userRows, info.category, EMAIL_CHANNEL_NAME);
    if (isTeamMode(own ?? effectiveMode)) continue;
    // A fixed default lifts weaker choices to itself; the page says "chosen more", so only stronger ones count.
    if (isFixed && isTeamMode(effectiveMode)) continue;
    deviating.push({ userId, ownMode: own ?? effectiveMode, effectiveMode });
  }
  return deviating;
}

type FoundCategory = {
  readonly category: string;
  readonly kind: "notice" | "alarm";
  readonly defaultMode: TeamSettingsCategory["defaultMode"];
  readonly info: CategoryInfo;
  readonly policy: NotificationPolicyRow | undefined;
  readonly lockedForAll: boolean;
  readonly teamMode: TeamSettingsCategory["defaultMode"];
  readonly deviating: readonly Omit<TeamSettingsPerson, "displayName">[];
};

function adjustableCategoriesOf(args: {
  readonly registry: Registry;
  readonly role: string;
  readonly policies: CategoryModeView["policies"];
  readonly policiesForAll: readonly NotificationPolicyRow[];
  readonly ownPolicies: readonly NotificationPolicyRow[];
  readonly rowsByMember: ReadonlyMap<string, readonly NotificationPreferenceRow[]>;
}): FoundCategory[] {
  const { registry, role, policies, policiesForAll, ownPolicies, rowsByMember } = args;
  const found: FoundCategory[] = [];
  for (const info of catalogCategories(registry, isMemberEntry)) {
    if (info.kind !== "notice" && info.kind !== "alarm") continue;
    if (!hasEmailChannel(info)) continue;
    const policy = categoryTeamDefault(info, EMAIL_CHANNEL_NAME, ownPolicies);
    const lockedForAll =
      role !== "" && categoryTeamDefault(info, EMAIL_CHANNEL_NAME, policiesForAll)?.locked === true;
    const view = {
      registry,
      info,
      policies,
      channel: EMAIL_CHANNEL_NAME,
    };
    // What applies to someone who never chose: the team default, else the catalog default.
    const teamMode = effectiveCategoryMode({ ...view, rows: [] });
    const deviating = deviatingPeopleOf({
      registry,
      info,
      teamMode,
      rowsByMember,
      view,
      isFixed: policy?.locked === true || lockedForAll,
    });
    // What the catalog alone would do, shown when no team default exists.
    const defaultMode = effectiveCategoryMode({
      ...view,
      policies: role === "" ? [] : policiesForAll,
      rows: [],
    });
    found.push({
      category: info.category,
      kind: info.kind,
      defaultMode,
      info,
      policy,
      lockedForAll,
      teamMode,
      deviating,
    });
  }
  return found;
}

function settingsCategoryOf(
  item: FoundCategory,
  names: Awaited<ReturnType<typeof resolvePersonNames>>,
): TeamSettingsCategory {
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
    plainSwitch: !isInstantCategory(item.info),
    policy:
      item.policy === undefined
        ? null
        : {
            mode: item.policy.mode,
            locked: item.policy.locked,
            setBy: setterOf(names, item.policy.setByUserId),
          },
    lockedForAll: item.lockedForAll,
    effectiveMode: item.teamMode,
    deviating: { total: item.deviating.length, people },
  };
}

export const teamNotificationSettingsQuery = defineQueryHandler({
  name: "team-notification-settings",
  schema: z.object({
    // Left out or empty: the defaults for everyone. Otherwise the view for people holding this role.
    role: z.string().max(100).default(""),
  }),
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
    const allPolicies = await selectAllNotificationPolicies(db, tenantId);
    const roleCounts = rolesWithStoredDefaults(await roleCountsOfTenant(db, tenantId), allPolicies);
    // A role that nobody holds and has no default shows the view for everyone instead of an empty one.
    const role = roleCounts.has(query.payload.role) ? query.payload.role : "";
    const everyone = await selectMany<{ userId: string; roles: string }>(
      db,
      tenantMembershipsTable,
      { tenantId },
    );
    const members =
      role === "" ? everyone : everyone.filter((member) => parseRoles(member.roles).includes(role));
    const memberIds = new Set(members.map((member) => member.userId));
    // What applies to someone of this view, and what applies "like for everyone" without a role row.
    const policies = resolvePoliciesForRoles(allPolicies, role === "" ? [] : [role]);
    const policiesForAll = allPolicies.filter(isForAll);
    const ownPolicies = allPolicies
      .filter((row) => (row.role ?? "") === role)
      .map((row) => ({ ...row, role: "" }));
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

    const found = adjustableCategoriesOf({
      registry: ctx.registry,
      role,
      policies,
      policiesForAll,
      ownPolicies,
      rowsByMember,
    });

    const named = found.flatMap((item) => item.deviating.slice(0, MAX_NAMED_PEOPLE));
    const names = await resolvePersonNames(db, [
      ...named.map((person) => person.userId),
      ...found.map((item) => item.policy?.setByUserId ?? null),
    ]);
    const categories = found.map((item) => settingsCategoryOf(item, names));
    return {
      tenantId,
      tenantName,
      memberCount: members.length,
      role,
      roles: [...roleCounts].map(([name, count]) => ({
        role: name,
        count,
        hasOwnDefault: allPolicies.some((row) => row.role === name),
      })),
      categories,
      collectedMail: collectedMailOfCurrentTenant(ctx.tz, collectionScheduleOf(ctx.registry)),
    };
  },
});
