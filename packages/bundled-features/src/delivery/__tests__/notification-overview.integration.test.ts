// The settings overviews and the "all my administrations" write: what a person sees per category
// and tenant, what the owner sees of the team, and that a write never leaves the person's own
// memberships.

import { describe, expect, test } from "bun:test";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type NotificationCatalogEntry,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { outcomeOf, updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import type {
  NotificationSettingsResult,
  SetPreferenceResult,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { type Account, storedTenant } from "../../__tests__/account-stage.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createChannelPushFeature, createInMemoryPushTransport } from "../../channel-push/index.ts";
import { createJobsFeature } from "../../jobs/index.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { notificationPreferencesTable } from "../tables.ts";
import { upsertPreference } from "../upsert-preference.ts";
import { DeliveryErrors, DeliveryHandlers, DeliveryQueries } from "../web/public-names.ts";
import type { TeamNotificationSettingsResult } from "../web/settings-types.ts";
import { categoryTexts, deliverySuite, notice, REPORT, setTeamDefault } from "./delivery-stage.ts";

const byMail = { channels: { email: "on" } } as const;
const forAdmins = { recipientRoles: ["TenantAdmin"] };
const toAddress = { ...byMail, audience: "address" } as const;
const toOperator = { ...byMail, audience: "operator" } as const;
const CATALOG: Record<string, NotificationCatalogEntry> = {
  // The operator entry first on purpose: what the team sees must not depend on the order.
  "updates-operator": notice("updates", 24, toOperator),
  update: notice("updates", 24),
  siren: notice("sirens", 1, {
    kind: "alarm",
    channels: { inApp: "on", push: "on" },
    sound: true,
  }),
  badge: notice("badges", 1, { kind: "alarm", channels: { inApp: "on" } }),
  letter: notice("letters", 1, toAddress),
  "mixed-member": notice("mixed", 24),
  "mixed-address": notice("mixed", 1, toAddress),
  audit: notice("audits", 24, forAdmins),
  digest: notice("digests", 1, { channels: { email: "off" }, recipientRoles: ["DigestReader"] }),
  outage: notice("outages", 1, toOperator),
  plan: notice("plans", 1, { ...byMail, ...forAdmins, kind: "security" }),
};
const probe = defineFeature("ovw", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations(
    categoryTexts({
      updates: ["Updates", "Deadlines and approvals."],
      sirens: ["Sirens", "Wake me up."],
      badges: ["Badges", "Only in the app."],
      letters: ["Letters", "Goes to an address."],
      mixed: ["Mixed", "To members and to an address."],
      audits: ["Audits", "Goes to administrators."],
      digests: ["Digests", "One mail a day."],
      outages: ["Outages", "For the operator."],
      plans: ["Plans", "Goes to administrators, always."],
    }),
  );
  for (const [name, catalog] of Object.entries(CATALOG)) r.notification({ name, catalog });
});

const { stack, member } = deliverySuite({
  features: [
    createAuthFoundationFeature(),
    createJobsFeature(),
    createSessionsFeature(),
    createChannelPushFeature({ transport: createInMemoryPushTransport() }),
    probe,
  ],
});

const ADMIN = ["TenantAdmin"];
const EVERYWHERE = { scope: "all-memberships" };
type Mode = "immediate" | "when-unread" | "never" | "default";

const person = (displayName: string, tenants: readonly TenantId[], roles = ["Member"]) =>
  member(undefined, { displayName, tenants, roles });
/** Anna in two new workspaces; her session is in the first. */
async function annaInTwo() {
  const here = await storedTenant(stack, "Hausverwaltung Berger");
  const there = await storedTenant(stack, "WEG-Verwaltung Nord");
  return { anna: await person("Anna Keller", [here, there]), here, there };
}
const lead = (tenantId: TenantId, displayName = "Thomas Berger") =>
  person(displayName, [tenantId], ADMIN);

const preferenceOf = (notificationType: string, mode: Mode, extra: object = {}) => ({
  notificationType,
  channel: "email",
  mode,
  ...extra,
});
const setOwn = async (actor: Account, type: string, mode: Mode, extra?: object) => {
  const input = preferenceOf(type, mode, extra);
  const { results } = await stack.http.writeOk<SetPreferenceResult>(
    DeliveryHandlers.setPreference,
    input,
    actor,
  );
  return results && Object.fromEntries(results.map((entry) => [entry.tenantId, entry.status]));
};
const refusalOf = async (actor: Account, type: string, extra?: object) =>
  outcomeOf(
    await stack.http.write(
      DeliveryHandlers.setPreference,
      preferenceOf(type, "never", extra),
      actor,
    ),
  );
const setDefault = async (setter: Account, category: string, mode: Mode, locked = false) =>
  expect((await setTeamDefault(stack, setter, { category, mode, locked }, setter)).status).toBe(
    200,
  );

const overview = (actor: Account) =>
  stack.http.queryOk<NotificationSettingsResult>(DeliveryQueries.notificationSettings, {}, actor);
const namesOf = (groups: readonly { readonly category: string }[]) =>
  groups.map(({ category }) => category).sort();
/** What the person's page shows for the mails of a category, per workspace. */
async function mailRows(actor: Account, category = "updates") {
  const shown = (await overview(actor)).categories.find((entry) => entry.category === category);
  return (shown?.perTenant ?? []).map(({ channels }) =>
    channels.find(({ channel }) => channel === "email"),
  );
}

/** The types the person has a stored choice for, or all stored choices of the workspace. */
async function storedChoices(tenantId: TenantId, { id: userId }: { readonly id?: string } = {}) {
  const rows = await selectMany<{ notificationType: string }>(
    stack.db,
    notificationPreferencesTable,
    { tenantId, ...(userId !== undefined && { userId }) },
  );
  return rows.map(({ notificationType }) => notificationType);
}

describe("own overview across workspaces", () => {
  test("lists each own workspace by name, and the lock with the name of who set it", async () => {
    const { anna, here } = await annaInTwo();
    await setDefault(await lead(here), "updates", "immediate", true);

    const result = await overview(anna);

    expect(result.currentTenantId).toBe(here);
    expect(result.tenants.map(({ tenantName }) => tenantName)).toEqual([
      "Hausverwaltung Berger",
      "WEG-Verwaltung Nord",
    ]);
    expect(result.categories.find(({ category }) => category === "updates")).toMatchObject({
      kind: "notice",
      labelKey: "delivery.category.updates.label",
      whenUnreadChannels: ["email"],
    });
    expect(result.emailBlockedTenantIds).toEqual([]);
    const lockedBy = { kind: "person", displayName: "Thomas Berger" };
    expect(await mailRows(anna)).toMatchObject([
      { own: null, effective: "immediate", locked: true, lockedBy, lockedByYou: false },
      { own: null, locked: false, lockedBy: null },
    ]);
  });

  test("who fixed the default is told so, until the person is no admin any more", async () => {
    const thomas = await lead(await storedTenant(stack));
    const { tenantId, id: userId } = thomas;
    await setDefault(thomas, "updates", "immediate", true);
    expect(await mailRows(thomas)).toMatchObject([{ lockedByYou: true }]);

    await updateRows(
      stack.db,
      tenantMembershipsTable,
      { roles: JSON.stringify(["Member"]) },
      { tenantId, userId },
      { projectionOnly: "the setter has lost the admin role" },
    );

    expect(await mailRows({ ...thomas, roles: ["Member"] })).toMatchObject([
      { lockedByYou: false, lockedBy: { kind: "removed" } },
    ]);
  });

  test("a setter without a person behind it is shown as removed, never with a name", async () => {
    const anna = await member();
    await setTeamDefault(stack, anna, { category: "reports", mode: "immediate", locked: true });

    const [row] = await mailRows(anna, "reports");

    expect(row).toMatchObject({ locked: true });
    expect(row?.lockedBy).toEqual({ kind: "removed" });
  });

  test("without the own choice the team default counts again, in every workspace", async () => {
    const { anna, here, there } = await annaInTwo();
    await setDefault(await lead(here), "updates", "when-unread", true);
    const everywhere: Record<TenantId, "written"> = { [here]: "written", [there]: "written" };

    expect(await setOwn(anna, "category:updates", "immediate", EVERYWHERE)).toEqual(everywhere);
    const chosen = { own: "immediate", hasOwnChoice: true };
    expect(await mailRows(anna)).toMatchObject([chosen, chosen]);

    expect(await setOwn(anna, "category:updates", "default", EVERYWHERE)).toEqual(everywhere);
    const none = { own: null, hasOwnChoice: false };
    expect(await mailRows(anna)).toMatchObject([{ ...none, effective: "when-unread" }, none]);
  });

  test("switching the topic on wins over an earlier opt-out from one notification", async () => {
    const anna = await member("never", { types: [REPORT] });
    expect(await mailRows(anna, "reports")).toMatchObject([{ effective: "never" }]);

    await setOwn(anna, "category:reports", "immediate");

    expect(await mailRows(anna, "reports")).toMatchObject([{ effective: "immediate" }]);
  });
});

describe("which categories a person sees", () => {
  // Not among them: only in the app (badges), to an address (letters), for other roles or the
  // operator, and what nobody can switch off.
  const OPEN = ["deadlines", "fires", "mixed", "promos", "reports", "sirens", "updates"];

  test.each([
    { who: "a member", roles: ["Member"], session: [], more: [], always: [] },
    { who: "an admin", roles: ADMIN, session: ADMIN, more: ["audits"], always: ["plans"] },
    {
      who: "an operator",
      roles: ["Member"],
      session: ["SystemAdmin"],
      more: ["outages"],
      always: [],
    },
  ])("$who", async ({ roles, session, more, always }) => {
    const someone = await member(undefined, { roles });

    const result = await overview({ ...someone, roles: [...roles, ...session] });

    expect(namesOf(result.categories)).toEqual([...OPEN, ...more].sort());
    expect(namesOf(result.always)).toEqual(["logins", ...always]);
    expect(result.categories.filter(({ rings }) => rings).map(({ category }) => category)).toEqual([
      "sirens",
    ]);
  });

  test("a category for some roles counts each membership, not the session", async () => {
    const { anna, here, there } = await annaInTwo();
    const third = await storedTenant(stack, "Fremde GmbH");
    await seedTenantMembership(stack.db, { userId: anna.id, tenantId: third, roles: ADMIN });

    const { categories, always } = await overview({ ...anna, roles: ADMIN });

    const placesOf = (name: string) =>
      categories
        .find(({ category }) => category === name)
        ?.perTenant.map(({ tenantId }) => tenantId)
        .sort();
    expect(placesOf("audits")).toEqual([third]);
    expect(placesOf("reports")).toEqual([here, there, third].sort());
    expect(namesOf(always)).toEqual(["logins", "plans"]);
  });

  test("an operator sees the team's lock although an operator entry comes first", async () => {
    const olga = await member();
    await setTeamDefault(stack, olga, { category: "updates", mode: "when-unread", locked: true });
    const session = { ...olga, roles: ["Member", "SystemAdmin"] };

    expect(await mailRows(session)).toMatchObject([{ locked: true, teamDefault: "when-unread" }]);
    expect((await overview(session)).appHasInbox).toBe(true);
  });

  test("a category without a switch cannot be written either", async () => {
    const anna = await member();
    const unknown = await refusalOf(anna, "category:nope");
    expect(unknown).toBe(`422 ${DeliveryErrors.unknownCategory}`);

    expect(await refusalOf(anna, "category:letters")).toBe(unknown);
    expect(await refusalOf(anna, "category:outages")).toBe(unknown);
    const session = { ...anna, roles: ["Member", "SystemAdmin"] };
    expect(await refusalOf(session, "category:outages")).toBe("200");
  });
});

describe("a choice for all memberships", () => {
  test("a mode offered for a topic that also mails an address can be saved", async () => {
    const { anna, here, there } = await annaInTwo();
    const { categories } = await overview(anna);
    const mixed = categories.find(({ category }) => category === "mixed");
    expect(mixed?.whenUnreadChannels).toContain("email");

    expect(await setOwn(anna, "category:mixed", "when-unread", EVERYWHERE)).toEqual({
      [here]: "written",
      [there]: "written",
    });
  });

  test("skips the workspace with a stronger locked default and names who set it", async () => {
    const { anna, here, there } = await annaInTwo();
    const dora = await member();
    await setDefault(await lead(here), "updates", "immediate", true);

    const { results } = await stack.http.writeOk<SetPreferenceResult>(
      DeliveryHandlers.setPreference,
      preferenceOf("category:updates", "never", EVERYWHERE),
      anna,
    );

    expect(results).toHaveLength(2);
    expect(results?.find(({ tenantId }) => tenantId === here)).toMatchObject({
      status: "locked",
      lockedBy: { kind: "person", displayName: "Thomas Berger" },
    });
    expect(results?.find(({ tenantId }) => tenantId === there)?.status).toBe("written");
    expect(await storedChoices(here, anna)).toEqual([]);
    expect(await storedChoices(there, anna)).toEqual(["category:updates"]);
    expect(await storedChoices(dora.tenantId)).toEqual([]);
    expect(await mailRows(anna)).toMatchObject([{ own: null }, { own: "never" }]);
  });

  test("the input narrows it to some own workspaces, but never opens a foreign one", async () => {
    const foreign = await storedTenant(stack, "Fremde GmbH");
    const chosenFor = async (input: (places: { here: TenantId; there: TenantId }) => object) => {
      const places = await annaInTwo();
      const extra = { ...EVERYWHERE, ...input(places) };
      const results = await setOwn(places.anna, "category:reports", "never", extra);
      const stored = [await storedChoices(places.here), await storedChoices(places.there)];
      const names = { [places.here]: "here", [places.there]: "there", [foreign]: "foreign" };
      return {
        results: Object.keys(results ?? {})
          .map((id) => names[id])
          .sort(),
        stored: stored.map((types) => types.length),
      };
    };

    expect(await chosenFor(() => ({ tenantId: foreign, memberships: [foreign] }))).toEqual({
      results: ["here", "there"],
      stored: [1, 1],
    });
    expect(await chosenFor(({ there }) => ({ tenantIds: [there] }))).toEqual({
      results: ["there"],
      stored: [0, 1],
    });
    expect(await chosenFor(({ here }) => ({ tenantIds: [here, foreign] }))).toEqual({
      results: ["here"],
      stored: [1, 0],
    });
    expect(await storedChoices(foreign)).toEqual([]);
  });

  test("without it only the current workspace is written, and none can be chosen", async () => {
    const { anna, here, there } = await annaInTwo();
    const chosen = { scope: "current", tenantIds: [there] };
    expect(await refusalOf(anna, "category:reports", chosen)).toBe(
      `422 ${DeliveryErrors.tenantIdsNeedAllMemberships}`,
    );
    expect(await storedChoices(here)).toEqual([]);
    expect(await storedChoices(there)).toEqual([]);

    const session = { ...anna, tenantId: there };
    expect(await setOwn(session, "category:reports", "when-unread")).toBeUndefined();
    expect(await storedChoices(there)).toEqual(["category:reports"]);
    expect(await storedChoices(here)).toEqual([]);
  });

  test("a SystemAdmin can switch a topic off in the system tenant too", async () => {
    const olli = await member(undefined, { globalRoles: ["SystemAdmin"] });
    const session = { ...olli, roles: ["Member"] };

    const { tenants } = await overview(session);
    expect(tenants.find(({ tenantId }) => tenantId === SYSTEM_TENANT_ID)?.tenantName).toBe(
      "Platform",
    );

    expect(await setOwn(session, "category:reports", "never", EVERYWHERE)).toEqual({
      [olli.tenantId]: "written",
      [SYSTEM_TENANT_ID]: "written",
    });
    expect(await storedChoices(SYSTEM_TENANT_ID, olli)).toEqual(["category:reports"]);
  });
});

describe("team overview", () => {
  const teamOverview = (actor: Account) =>
    stack.http.queryOk<TeamNotificationSettingsResult>(
      DeliveryQueries.teamNotificationSettings,
      {},
      actor,
    );
  const teamRow = async (actor: Account, category = "reports") =>
    (await teamOverview(actor)).categories.find((entry) => entry.category === category);
  const deviating = (
    { id: userId }: Account,
    displayName: string,
    mode: Exclude<Mode, "default">,
  ) => ({
    userId,
    displayName,
    ownMode: mode,
    effectiveMode: mode,
  });

  test("a member is refused", async () => {
    const error = await stack.http.queryErr(
      DeliveryQueries.teamNotificationSettings,
      {},
      await member(),
    );
    expect(error.httpStatus).toBe(403);
  });

  test("lists what mails the team, and marks a plain mail switch", async () => {
    const olga = await lead(await storedTenant(stack));

    const { categories } = await teamOverview(olga);

    // Neither letters, outages (addresses, the operator) nor badges and sirens (no mail).
    expect(namesOf(categories)).toEqual([
      "audits",
      "deadlines",
      "digests",
      "fires",
      "mixed",
      "reports",
      "updates",
    ]);
    const plain = (name: string) =>
      categories.find(({ category }) => category === name)?.plainSwitch;
    expect([plain("digests"), plain("updates")]).toStrictEqual([true, false]);
    const letters = { category: "letters", mode: "never" };
    expect(await outcomeOf(await setTeamDefault(stack, olga, letters, olga))).toBe(
      `422 ${DeliveryErrors.unknownCategory}`,
    );
  });

  test("shows the member count and who deviates in this workspace, not elsewhere", async () => {
    const tenantId = await storedTenant(stack, "Olgas Verwaltung");
    const olga = await lead(tenantId, "Olga Owner");
    const carl = await person("Carl Eigen", [tenantId]);
    const elsewhere = await storedTenant(stack);
    const both = await person("Beide", [tenantId, elsewhere]);
    await setDefault(olga, "reports", "when-unread");
    await setOwn(carl, "category:reports", "immediate");
    await setOwn({ ...both, tenantId: elsewhere }, "category:reports", "never");

    expect(await teamOverview(olga)).toMatchObject({
      tenantId,
      memberCount: 3,
      tenantName: "Olgas Verwaltung",
    });
    const reports = await teamRow(olga);
    // The catalog default, independent of the team default just set.
    expect(reports?.defaultMode).toBe("immediate");
    expect(reports?.policy).toMatchObject({
      mode: "when-unread",
      locked: false,
      setBy: { kind: "person", displayName: "Olga Owner" },
    });
    expect(reports?.deviating).toEqual({
      total: 1,
      people: [deviating(carl, "Carl Eigen", "immediate")],
    });
  });

  test("counts single opt-outs, and under a fixed default only stronger choices", async () => {
    const olga = await lead(await storedTenant(stack));
    const { tenantId } = olga;
    const vera = await member("never", { tenantId, types: [REPORT], displayName: "Vera Alt" });
    expect((await teamRow(olga))?.deviating).toEqual({
      total: 1,
      people: [deviating(vera, "Vera Alt", "never")],
    });

    const mara = await person("Mara Mehr", [tenantId]);
    await setOwn(mara, "category:reports", "immediate");
    await setOwn(await person("Wim Weniger", [tenantId]), "category:reports", "never");
    await setDefault(olga, "reports", "when-unread", true);
    expect((await teamRow(olga))?.deviating).toEqual({
      total: 1,
      people: [deviating(mara, "Mara Mehr", "immediate")],
    });
  });

  test("a plain switch stored as collected counts as on, only switched off deviates", async () => {
    const olga = await lead(await storedTenant(stack));
    const { tenantId } = olga;
    const readers = ["Member", "DigestReader"];
    const sam = await person("Sam Sammelt", [tenantId], readers);
    const nina = await person("Nina Nie", [tenantId], readers);
    const stored = await upsertPreference(createTenantDb({ db: stack.db, tenantId }), sam, {
      tenantId,
      userId: sam.id,
      notificationType: "category:digests",
      channel: "email",
      enabled: true,
      collected: true,
    });
    expect(stored.isSuccess).toBe(true);
    await setOwn(nina, "category:digests", "never");
    await setDefault(olga, "digests", "immediate");

    const digests = await teamRow(olga, "digests");

    expect(digests?.deviating.total).toBe(1);
    expect(digests?.deviating.people.map(({ userId }) => userId)).toEqual([nina.id]);
  });

  test("names at most 100 people and still reports the total", async () => {
    const tenantId = await storedTenant(stack);
    for (let index = 0; index < 103; index += 1) {
      await setOwn(await person(`Mitglied ${index}`, [tenantId]), "category:reports", "never");
    }

    const reports = await teamRow(await lead(tenantId));

    expect(reports?.deviating.total).toBe(103);
    expect(reports?.deviating.people).toHaveLength(100);
  });
});
