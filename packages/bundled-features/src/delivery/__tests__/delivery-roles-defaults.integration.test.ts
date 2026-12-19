// Defaults per role over HTTP: only the lead may set them, an unknown role is rejected, a
// Verwaltung never sees or changes another one, and a new person starts with the default of their role.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { selectPoliciesForMembers } from "../db/queries/policies.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliveryModeNow } from "../jobs.ts";
import { catalogEntryOf } from "../notification-catalog.ts";
import { notificationPoliciesTable } from "../tables.ts";
import { upsertPolicy } from "../upsert-policy.ts";
import { DeliveryErrors } from "../web/public-names.ts";

const tenantId = testTenantId(851);
const otherTenantId = testTenantId(852);
const lead = createTestUser({ id: 8501, tenantId, roles: ["TenantAdmin"] });
const plainMember = createTestUser({ id: 8502, tenantId, roles: ["Member"] });
const otherLead = createTestUser({ id: 8503, tenantId: otherTenantId, roles: ["TenantAdmin"] });
// The catalog allows the app list, but this app does not mount it: nothing can be read there.
const probe = defineFeature("roles-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
    },
  });
  r.notification({
    name: "deadline",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 7 * 24 * 60,
    },
  });
});

const DEADLINE = "roles-probe:notify:deadline";

let stack: TestStack;
let counter = 0;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: createInMemoryTransport(),
        resolveEmail: async () => null,
      }),
      probe,
    ],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafePushTables(stack.db, { tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [eventsTable, notificationPoliciesTable, tenantMembershipsTable]);
  await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Berger" });
  await seedTenant(stack.db, { id: otherTenantId, key: `t-${otherTenantId}`, name: "Other" });
});

async function newMember(roles: string[], tenant = tenantId): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `roles-${counter}@example.com`,
    displayName: `Roles ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: tenant, roles });
  return id;
}

const SET_POLICY = "delivery:write:set-policy";
const rolePolicy = (role: string) => ({
  category: "deadlines",
  channel: "email",
  mode: "never",
  locked: false,
  role,
});
const setRolePolicy = (caller: typeof lead, role: string) =>
  stack.http.write(SET_POLICY, rolePolicy(role), caller);

describe("defaults per role", () => {
  test("a role that nobody holds is rejected and nothing is stored", async () => {
    await newMember(["Praktikum"]);
    const error = await stack.http.writeErr(SET_POLICY, rolePolicy("Ghost"), lead);
    expect(JSON.stringify(error)).toContain(DeliveryErrors.unknownRole);
    const read = await selectPoliciesForMembers(
      createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
      tenantId,
      [],
    );
    expect(read.size).toBe(0);
  });

  test("a plain member may not set a default", async () => {
    await newMember(["Praktikum"]);
    expect((await setRolePolicy(plainMember, "Praktikum")).ok).toBe(false);
  });

  test("another Verwaltung cannot set a role it does not have, and changes nothing here", async () => {
    const intern = await newMember(["Praktikum"]);
    const error = await stack.http.writeErr(SET_POLICY, rolePolicy("Praktikum"), otherLead);
    expect(JSON.stringify(error)).toContain(DeliveryErrors.unknownRole);
    const read = await selectPoliciesForMembers(
      createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
      tenantId,
      [intern],
    );
    expect(read.get(intern) ?? []).toHaveLength(0);
  });

  test("a person with the role gets the role default, a person without it gets none", async () => {
    const intern = await newMember(["Praktikum"]);
    const clerk = await newMember(["Sachbearbeitung"]);
    expect((await setRolePolicy(lead, "Praktikum")).ok).toBe(true);
    const read = await selectPoliciesForMembers(
      createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
      tenantId,
      [intern, clerk],
    );
    expect(read.get(intern)?.map((row) => row.mode)).toEqual(["never"]);
    expect(read.get(clerk) ?? []).toHaveLength(0);
  });

  test("someone who joins later with that role starts with its default", async () => {
    await newMember(["Praktikum"]);
    expect((await setRolePolicy(lead, "Praktikum")).ok).toBe(true);
    const newcomer = await newMember(["Praktikum"]);
    const read = await selectPoliciesForMembers(
      createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
      tenantId,
      [newcomer],
    );
    expect(read.get(newcomer)?.[0]?.mode).toBe("never");
  });

  test("the team screen lists only roles that occur, with how many people hold them", async () => {
    await newMember(["Praktikum"]);
    await newMember(["Praktikum"]);
    await newMember(["Sachbearbeitung"]);
    const result = await stack.http.queryOk<{ roles: { role: string; count: number }[] }>(
      "delivery:query:team-notification-settings",
      { role: "Praktikum" },
      lead,
    );
    expect(result.roles.find((entry) => entry.role === "Praktikum")?.count).toBe(2);
    expect(result.roles.some((entry) => entry.role === "Ghost")).toBe(false);
  });

  type TeamView = {
    role: string;
    roles: { role: string; count: number; hasOwnDefault: boolean }[];
    categories: {
      category: string;
      effectiveMode: string;
      lockedForAll: boolean;
      policy: { mode: string } | null;
    }[];
  };
  const teamView = (role: string) =>
    stack.http.queryOk<TeamView>("delivery:query:team-notification-settings", { role }, lead);

  test("a role that lost its last person stays listed with a count of 0 until its default is removed", async () => {
    await newMember(["Praktikum"]);
    expect((await setRolePolicy(lead, "Praktikum")).ok).toBe(true);
    await resetTestTables(stack.db, [tenantMembershipsTable]);

    const listed = await teamView("Praktikum");
    expect(listed.roles).toEqual([{ role: "Praktikum", count: 0, hasOwnDefault: true }]);
    expect(listed.role).toBe("Praktikum");
    expect(listed.categories.find((entry) => entry.category === "deadlines")?.policy?.mode).toBe(
      "never",
    );

    const removal = await stack.http.write(
      SET_POLICY,
      { ...rolePolicy("Praktikum"), mode: null },
      lead,
    );
    expect(removal.ok).toBe(true);
    const after = await teamView("Praktikum");
    expect(after.roles).toEqual([]);
    expect(after.role).toBe("");
  });

  test("a role under a default fixed for all shows what really applies", async () => {
    await newMember(["Praktikum"]);
    const forAll = { ...rolePolicy(""), mode: "immediate", locked: true };
    expect((await stack.http.write(SET_POLICY, forAll, lead)).ok).toBe(true);
    expect(
      (await stack.http.write(SET_POLICY, { ...rolePolicy("Praktikum"), mode: "never" }, lead)).ok,
    ).toBe(true);

    const view = await teamView("Praktikum");
    const deadlines = view.categories.find((entry) => entry.category === "deadlines");
    expect(deadlines?.lockedForAll).toBe(true);
    expect(deadlines?.policy?.mode).toBe("never");
    expect(deadlines?.effectiveMode).toBe("immediate");
  });
});

describe("an app without the list in the app", () => {
  test("only if unread is neither offered nor accepted", async () => {
    const member = createTestUser({
      id: await newMember(["Member"]),
      tenantId,
      roles: ["Member"],
    });
    const offered = await stack.http.queryOk<{
      categories: { category: string; whenUnreadChannels: string[] }[];
    }>("delivery:query:notification-settings", {}, member);
    expect(
      offered.categories.find((entry) => entry.category === "deadlines")?.whenUnreadChannels,
    ).toEqual([]);

    const own = await stack.http.writeErr(
      "delivery:write:set-preference",
      { notificationType: "category:deadlines", channel: "email", mode: "when-unread" },
      member,
    );
    expect(JSON.stringify(own)).toContain(DeliveryErrors.whenUnreadNotPossible);
    const team = await stack.http.writeErr(
      SET_POLICY,
      { ...rolePolicy(""), mode: "when-unread" },
      lead,
    );
    expect(JSON.stringify(team)).toContain(DeliveryErrors.whenUnreadNotPossible);
  });

  test("a fixed default stored before this was refused sends at once, and the screens say so", async () => {
    const id = await newMember(["Member"]);
    const db = createTenantDb({ db: stack.db, tenantId, mode: "tenant" });
    const stored = await upsertPolicy(db, lead, {
      tenantId,
      category: "deadlines",
      channel: "email",
      mode: "when-unread",
      locked: true,
      setByUserId: null,
    });
    expect(stored.isSuccess).toBe(true);

    const entry = catalogEntryOf(stack.registry, DEADLINE);
    if (entry === undefined) throw new Error("the probe notification has a catalog entry");
    const message = {
      notificationType: DEADLINE,
      channelName: "email",
      priority: "normal",
    } as const;
    expect(await deliveryModeNow(message, stack.db, stack.registry, tenantId, id, entry)).toBe(
      "immediate",
    );

    const own = await stack.http.queryOk<{
      categories: {
        category: string;
        perTenant: {
          channels: { channel: string; effective: string; teamDefault: string; locked: boolean }[];
        }[];
      }[];
    }>(
      "delivery:query:notification-settings",
      {},
      createTestUser({ id, tenantId, roles: ["Member"] }),
    );
    const mail = own.categories
      .find((item) => item.category === "deadlines")
      ?.perTenant[0]?.channels.find((item) => item.channel === "email");
    expect(mail).toMatchObject({ effective: "immediate", teamDefault: "immediate", locked: true });

    const team = await stack.http.queryOk<{
      categories: { category: string; effectiveMode: string; policy: { mode: string } | null }[];
    }>("delivery:query:team-notification-settings", {}, lead);
    const deadlines = team.categories.find((item) => item.category === "deadlines");
    expect(deadlines?.effectiveMode).toBe("immediate");
    expect(deadlines?.policy?.mode).toBe("immediate");
  });
});
