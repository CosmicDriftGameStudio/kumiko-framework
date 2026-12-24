// The team default for email: who may set it, for everyone or for one role, which messages it can
// cover, how it combines with a person's own choice (a locked default is a floor, never a ceiling),
// and what the send job does with it.

import { describe, expect, test } from "bun:test";
import {
  createTenantDataDestroyDb,
  createTenantDb,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { generateDeterministicId } from "@cosmicdrift/kumiko-framework/utils";
import { colleagueOf, outcomeOf, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { NotificationSettingsResult } from "@cosmicdrift/kumiko-types/notification-settings";
import { type Account, storedTenant } from "../../__tests__/account-stage.ts";
import { createInMemoryTransport } from "../../channel-email/index.ts";
import { selectPoliciesForMembers } from "../db/queries/policies.ts";
import { deliveryModeNow, deliverySendJob } from "../jobs.ts";
import { catalogEntryOf } from "../notification-catalog.ts";
import { notificationPolicyTenantDestroyHook } from "../policy-tenant-destroy.ts";
import { notificationPoliciesTable } from "../tables.ts";
import { upsertPolicy } from "../upsert-policy.ts";
import { DeliveryErrors, DeliveryHandlers, DeliveryQueries } from "../web/public-names.ts";
import {
  adminOf,
  categoryTexts,
  chooseMode,
  DEADLINE,
  deliverySuite,
  FIRE,
  LOGIN,
  leaveTenant,
  notice,
  operator,
  setTeamDefault,
} from "./delivery-stage.ts";
import { createPlainFallbackEmailFeature } from "./plain-email-channel.ts";

const badges = defineFeature("badges", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations(categoryTexts({ badges: ["Badges", "Only in the app."] }));
  r.notification({
    name: "badge",
    catalog: notice("badges", 1, { kind: "alarm", channels: { inApp: "on" } }),
  });
});

const { stack, member, notify, jobContext, attemptsOf, mailsTo } = deliverySuite({
  features: [badges],
});

const WHEN_UNREAD = { category: "deadlines", mode: "when-unread" };
const NEVER = { category: "deadlines", mode: "never" };
const LOCKED = { ...WHEN_UNREAD, locked: true };
const REFUSED_BY_LOCK = `422 ${DeliveryErrors.lockedByPolicy}`;

type PolicyRow = {
  readonly id: string;
  readonly role: string;
  readonly category: string;
  readonly mode: string | null;
  readonly locked: boolean;
  readonly setByUserId: string | null;
};
const policiesOf = (tenantId: TenantId) =>
  selectMany<PolicyRow>(stack.db, notificationPoliciesTable, { tenantId });

const setDefault = async (person: Account, policy: Record<string, unknown>, setter?: SessionUser) =>
  outcomeOf(await setTeamDefault(stack, person, policy, setter));
const choose = async (person: Account, type: string, mode: "immediate" | "when-unread" | "never") =>
  outcomeOf(await chooseMode(stack, person, type, mode));

/** What becomes of a mail to the person: "waits" for the unread check, "sent", or why it is not. */
async function fateOfMail(person: Account, type = DEADLINE): Promise<string> {
  const [job] = await notify(person, undefined, { type });
  if (!job) {
    const skipped = (await attemptsOf(person, type)).find(({ status }) => status === "skipped");
    return `skipped:${skipped?.error}`;
  }
  let waits = false;
  const onDefer = () => {
    waits = true;
  };
  const sentBefore = mailsTo(person).length;
  await deliverySendJob(job, jobContext(person.tenantId, { canDefer: true, onDefer }));
  if (waits) return "waits";
  return mailsTo(person).length > sentBefore ? "sent" : "lost";
}

describe("who may set a team default, and what it may cover", () => {
  test("a member is refused; an admin stores one row that names the latest setter", async () => {
    const person = await member();
    const { tenantId } = person;
    const [first, second] = [adminOf(person), adminOf(person)];

    expect(await setDefault(person, LOCKED, person)).toBe("403 access_denied");
    expect(await policiesOf(tenantId)).toEqual([]);

    expect(await setDefault(person, { ...LOCKED, mode: "immediate", locked: false }, first)).toBe(
      "200",
    );
    const row = { category: "deadlines", channel: "email", role: "" };
    expect(await policiesOf(tenantId)).toEqual([
      expect.objectContaining({ ...row, mode: "immediate", locked: false, setByUserId: first.id }),
    ]);

    expect(await setDefault(person, LOCKED, second)).toBe("200");
    expect(await policiesOf(tenantId)).toEqual([
      expect.objectContaining({
        ...row,
        mode: "when-unread",
        locked: true,
        setByUserId: second.id,
      }),
    ]);
  });

  test.each([
    ["security", "logins", "email", DeliveryErrors.policyKindNotAllowed],
    ["marketing", "promos", "email", DeliveryErrors.policyKindNotAllowed],
    ["an unknown category", "nope", "email", DeliveryErrors.unknownCategory],
    ["push", "deadlines", "push", DeliveryErrors.policyChannelNotAllowed],
    ["the list in the app", "deadlines", "inApp", DeliveryErrors.policyChannelNotAllowed],
    ["a category only in the app", "badges", "email", DeliveryErrors.policyChannelNotAllowed],
  ])("%s is refused", async (_what, category, channel, reason) => {
    const person = await member();
    const policy = { category, channel, mode: "immediate", locked: true };

    expect(await setDefault(person, policy)).toBe(`422 ${reason}`);
    expect(await policiesOf(person.tenantId)).toEqual([]);
  });

  test("when-unread needs a message in the app", async () => {
    const person = await member();
    const fires = { category: "fires", locked: true };

    expect(await setDefault(person, { ...fires, mode: "when-unread" })).toBe(
      `422 ${DeliveryErrors.whenUnreadNotPossible}`,
    );
    expect(await setDefault(person, { ...fires, mode: "immediate" })).toBe("200");
  });
});

describe("a team default and the choice of a person", () => {
  test.each([
    { own: undefined, policy: LOCKED, fate: "waits" },
    { own: "immediate", policy: LOCKED, fate: "sent" },
    { own: "never", policy: LOCKED, fate: "waits" },
    { own: undefined, policy: WHEN_UNREAD, fate: "waits" },
    { own: "never", policy: WHEN_UNREAD, fate: "skipped:preference_disabled" },
    { own: undefined, policy: NEVER, fate: "skipped:preference_disabled" },
    { own: "immediate", policy: NEVER, fate: "sent" },
  ] as const)("own choice $own under $policy: $fate", async ({ own, policy, fate }) => {
    const person = await member(own);
    expect(await setDefault(person, policy)).toBe("200");
    expect(await fateOfMail(person)).toBe(fate);
  });

  test("a lower choice applies again when the default is dropped", async () => {
    const person = await member("never");
    await setDefault(person, LOCKED);
    expect(await fateOfMail(person)).toBe("waits");

    expect(await setDefault(person, { ...LOCKED, mode: null })).toBe("200");

    expect(await fateOfMail(person)).toBe("skipped:preference_disabled");
  });

  test("an unsubscribe cannot undercut a locked default", async () => {
    const person = await member();
    await setDefault(person, LOCKED);

    await stack.http.writeOk(
      DeliveryHandlers.unsubscribeUser,
      { userId: person.id, notificationType: DEADLINE, channel: "email" },
      colleagueOf(person, ["SystemAdmin"]),
    );

    expect(await fateOfMail(person)).toBe("waits");
  });

  test("security, alarms and other tenants ignore a default that is not theirs", async () => {
    const person = await member();
    const stranger = await member();
    await setDefault(person, { ...NEVER, locked: true });

    expect(await fateOfMail(person)).toBe("skipped:preference_disabled");
    expect(await fateOfMail(person, LOGIN)).toBe("sent");
    expect(await fateOfMail(person, FIRE)).toBe("sent");
    expect(await fateOfMail(stranger)).toBe("sent");
  });

  test("only a choice below the lock is refused, and it names who set the lock", async () => {
    const person = await member();
    const lead = adminOf(person);
    await setDefault(person, LOCKED, lead);

    const refused = await chooseMode(stack, person, DEADLINE, "never");
    expect(await refused.clone().text()).toContain(lead.id);
    expect(await outcomeOf(refused)).toBe(REFUSED_BY_LOCK);
    expect(await choose(person, "category:deadlines", "never")).toBe(REFUSED_BY_LOCK);
    const switchedOff = { notificationType: DEADLINE, channel: "email", enabled: false };
    expect(
      await outcomeOf(await stack.http.write(DeliveryHandlers.setPreference, switchedOff, person)),
    ).toBe(REFUSED_BY_LOCK);

    expect(await choose(person, DEADLINE, "when-unread")).toBe("200");
    expect(await choose(person, DEADLINE, "immediate")).toBe("200");
    expect(await choose(person, FIRE, "never")).toBe("200");
  });
});

/** The modes of the team defaults that hold for each of `people`. */
async function defaultsFor(...people: readonly Account[]) {
  const tenantId = people[0]?.tenantId ?? operator.tenantId;
  const db = createTenantDb({ db: stack.db, tenantId, mode: "tenant" });
  const ids = people.map(({ id }) => id);
  const read = await selectPoliciesForMembers(db, tenantId, ids);
  return ids.map((id) => (read.get(id) ?? []).map(({ mode }) => mode));
}

type TeamView = {
  readonly role: string;
  readonly roles: readonly { role: string; count: number; hasOwnDefault: boolean }[];
  readonly categories: readonly {
    category: string;
    effectiveMode: string;
    lockedForAll: boolean;
    policy: { mode: string } | null;
  }[];
};
/** The team screen of a role, or of everyone, with the row of the deadlines. */
async function teamScreen(onStack: TestStack, person: Account, role = "") {
  const { teamNotificationSettings } = DeliveryQueries;
  const view = await onStack.http.queryOk<TeamView>(
    teamNotificationSettings,
    { role },
    adminOf(person),
  );
  const deadlines = view.categories.find(({ category }) => category === "deadlines");
  return {
    role: view.role,
    roles: view.roles,
    policy: deadlines?.policy?.mode ?? null,
    effective: deadlines?.effectiveMode,
    lockedForAll: deadlines?.lockedForAll,
  };
}

describe("a default for one role", () => {
  const INTERN = "Praktikum";
  const internsNever = { ...NEVER, role: INTERN };
  const intern = (tenantId?: TenantId) =>
    member(undefined, { roles: [INTERN], ...(tenantId && { tenantId }) });

  test("only an admin of the tenant sets it, only for a role somebody holds there", async () => {
    const person = await intern();
    const stranger = await member();
    const unknownRole = `422 ${DeliveryErrors.unknownRole}`;

    expect(await setDefault(person, { ...NEVER, role: "Ghost" })).toBe(unknownRole);
    expect(await setDefault(person, internsNever, person)).toBe("403 access_denied");
    expect(await setDefault(stranger, internsNever)).toBe(unknownRole);
    expect(await policiesOf(person.tenantId)).toEqual([]);
    expect(await policiesOf(stranger.tenantId)).toEqual([]);

    expect(await setDefault(person, internsNever)).toBe("200");
  });

  test("it holds for everyone with the role, also newcomers, and for nobody else", async () => {
    const person = await intern();
    const { tenantId } = person;
    const clerk = await member(undefined, { roles: ["Sachbearbeitung"], tenantId });
    await setDefault(person, internsNever);
    const newcomer = await intern(tenantId);

    expect(await defaultsFor(person, clerk, newcomer)).toEqual([["never"], [], ["never"]]);
  });

  test("the team screen counts occurring roles; a set default stays until removed", async () => {
    const person = await intern();
    const second = await intern(person.tenantId);
    const clerk = await member(undefined, {
      roles: ["Sachbearbeitung"],
      tenantId: person.tenantId,
    });
    const rolesNow = async () => (await teamScreen(stack, person, INTERN)).roles;
    expect(await rolesNow()).toEqual([
      { role: INTERN, count: 2, hasOwnDefault: false },
      { role: "Sachbearbeitung", count: 1, hasOwnDefault: false },
    ]);

    await setDefault(person, internsNever);
    for (const leaver of [person, second, clerk]) await leaveTenant(stack, leaver);
    expect(await teamScreen(stack, person, INTERN)).toMatchObject({
      role: INTERN,
      roles: [{ role: INTERN, count: 0, hasOwnDefault: true }],
      policy: "never",
    });

    expect(await setDefault(person, { ...internsNever, mode: null })).toBe("200");
    expect(await teamScreen(stack, person, INTERN)).toMatchObject({ role: "", roles: [] });
  });

  test("under a default fixed for all the screen shows what really applies", async () => {
    const person = await intern();
    await setDefault(person, { category: "deadlines", mode: "immediate", locked: true });
    expect(await setDefault(person, internsNever)).toBe("200");

    expect(await teamScreen(stack, person, INTERN)).toMatchObject({
      lockedForAll: true,
      policy: "never",
      effective: "immediate",
    });
  });

  test("it has its own row; the one for everybody stays as it was for all others", async () => {
    const person = await intern();
    const clerk = await member(undefined, { tenantId: person.tenantId });
    await setDefault(person, LOCKED);
    await setDefault(person, { ...internsNever, mode: "immediate", locked: true });

    const rows = await policiesOf(person.tenantId);
    const everybody = generateDeterministicId(
      "delivery:notification-policy",
      `${person.tenantId}|deadlines|email`,
    );
    expect(rows).toHaveLength(2);
    expect(rows.find(({ role }) => role === "")?.id).toBe(everybody);
    expect(rows.find(({ role }) => role === INTERN)?.id).not.toBe(everybody);
    expect(await defaultsFor(clerk)).toEqual([["when-unread"]]);
  });

  test("a rebuild from events written before roles existed gives the empty role", async () => {
    const person = await member();
    await setDefault(person, LOCKED);
    const [created] = await storedEvents(stack.db, {
      tenantId: person.tenantId,
      aggregateType: "notification-policy",
    });
    if (!created) throw new Error("expected the policy create event");
    const { role, ...payload } = created.payload;
    expect(role).toBe("");
    const tenantId = await storedTenant(stack);
    await append(stack.db, {
      aggregateId: crypto.randomUUID(),
      aggregateType: "notification-policy",
      tenantId,
      expectedVersion: 0,
      type: created.type,
      payload: { ...payload, ...("tenantId" in payload && { tenantId }) },
      metadata: { userId: "system" },
    });

    await rebuildProjection("delivery:projection:notification-policy-entity", {
      db: stack.db,
      registry: stack.registry,
    });

    expect(await policiesOf(tenantId)).toEqual([
      expect.objectContaining({ role: "", mode: "when-unread", locked: true }),
    ]);
  });
});

test("deleting a tenant removes its team defaults and keeps those of another", async () => {
  const person = await member();
  const stranger = await member();
  await setDefault(person, LOCKED);
  await setDefault(stranger, NEVER);

  const { tenantId } = person;
  const result = await notificationPolicyTenantDestroyHook({
    db: createTenantDataDestroyDb({
      db: stack.db,
      tenantId,
      grants: {
        unsafeRaw: { reason: "test: destroy hook of the team defaults", grants: ["unsafeRaw"] },
      },
    }),
    registry: stack.registry,
    tenantId,
  });

  expect(result.done).toBe(true);
  expect(await policiesOf(tenantId)).toEqual([]);
  expect(await policiesOf(stranger.tenantId)).toHaveLength(1);
});

// The catalog allows the list in the app, but this app does not mount it: nothing is read there.
describe("an app without the list in the app", () => {
  const { stack: mailOnly, member: mailMember } = deliverySuite({
    channels: [
      createPlainFallbackEmailFeature({
        transport: createInMemoryTransport(),
        resolveEmail: async () => null,
      }),
    ],
  });
  const ownScreen = async (person: Account) => {
    const { categories } = await mailOnly.http.queryOk<NotificationSettingsResult>(
      DeliveryQueries.notificationSettings,
      {},
      person,
    );
    const deadlines = categories.find(({ category }) => category === "deadlines");
    const email = deadlines?.perTenant[0]?.channels.find(({ channel }) => channel === "email");
    return { whenUnreadChannels: deadlines?.whenUnreadChannels, email };
  };

  test("only if unread is neither offered nor accepted", async () => {
    const person = await mailMember();
    const refused = `422 ${DeliveryErrors.whenUnreadNotPossible}`;

    expect((await ownScreen(person)).whenUnreadChannels).toEqual([]);
    const own = await chooseMode(mailOnly, person, "category:deadlines", "when-unread");
    expect(await outcomeOf(own)).toBe(refused);
    expect(await outcomeOf(await setTeamDefault(mailOnly, person, WHEN_UNREAD))).toBe(refused);
  });

  test("a fixed default from before the refusal sends at once, as the screens say", async () => {
    const person = await mailMember();
    const { id, tenantId } = person;
    const db = createTenantDb({ db: mailOnly.db, tenantId, mode: "tenant" });
    const old = { ...LOCKED, mode: "when-unread", channel: "email" } as const;
    const stored = await upsertPolicy(db, adminOf(person), { ...old, tenantId, setByUserId: null });
    expect(stored.isSuccess).toBe(true);

    const entry = catalogEntryOf(mailOnly.registry, DEADLINE);
    if (entry === undefined) throw new Error("the notification has a catalog entry");
    const message = {
      notificationType: DEADLINE,
      channelName: "email",
      priority: "normal",
    } as const;
    expect(
      await deliveryModeNow(message, mailOnly.db, mailOnly.registry, tenantId, id, entry),
    ).toBe("immediate");
    expect((await ownScreen(person)).email).toMatchObject({
      effective: "immediate",
      teamDefault: "immediate",
      locked: true,
    });
    expect(await teamScreen(mailOnly, person)).toMatchObject({
      policy: "immediate",
      effective: "immediate",
    });
  });
});
