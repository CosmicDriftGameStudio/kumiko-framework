// delivery:query:opted-in-user-ids over the real stack: preference rows are written through the
// event store (upsertPreference), the query is called in-process as a tenant's job system user (JWT verification strips the system
// role, so system identities cannot reach a handler over HTTP).

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { userTable } from "../../user/index.ts";
import { DeliveryQueries } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { notificationPoliciesTable, notificationPreferencesTable } from "../tables.ts";
import { upsertPolicy } from "../upsert-policy.ts";
import { upsertPreference } from "../upsert-preference.ts";

const DIGEST_TYPE = "app:notify:daily-digest";
const FORMER_DIGEST_TYPE = "app:notify:digest";
const INVOICE_TYPE = "app:notify:invoice-ready";
const BRIEFING_TYPE = "app:notify:briefing";
const BELL_ONLY_TYPE = "app:notify:briefing-ready";
const ADMIN_DIGEST_TYPE = "app:notify:admin-digest";
const BRIEFING_CATEGORY = "category:daily-briefing";

const tenantA = testTenantId(931);
const tenantB = testTenantId(932);
const tenantC = testTenantId(933);
const tenantD = testTenantId(934);
const tenantE = testTenantId(935);
const jobUserA = createSystemUser(tenantA);
const tenantAdminA = createTestUser({ id: 931, roles: ["TenantAdmin"], tenantId: tenantA });

const appFeature = defineFeature("app", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({ name: "daily-digest", renamedFrom: [FORMER_DIGEST_TYPE] });
  r.notification({ name: "invoice-ready" });
  r.notification({
    name: "briefing",
    catalog: {
      kind: "notice",
      category: "daily-briefing",
      channels: { email: "off" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({
    name: "briefing-ready",
    catalog: {
      kind: "notice",
      category: "daily-briefing",
      channels: { inApp: "on" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({
    name: "admin-digest",
    catalog: {
      kind: "notice",
      category: "admin-digests",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
      recipientRoles: ["TenantAdmin"],
    },
  });
  for (const audience of ["operator", "address"] as const) {
    r.notification({
      name: `${audience}-note`,
      catalog: {
        kind: "notice",
        category: `${audience}-notes`,
        channels: { email: "on" },
        timeToLiveMinutes: 60,
        audience,
      },
    });
  }
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createConfigFeature(), createTenantFeature(), createDeliveryFeature(), appFeature],
  });
  await unsafePushTables(stack.db, {
    notificationPoliciesTable,
    notificationPreferencesTable,
    userTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

async function setPreference(
  tenantId: typeof tenantA,
  userId: string,
  notificationType: string,
  channel: string,
  enabled: boolean,
): Promise<void> {
  await seedTenantMembership(stack.db, { userId, tenantId, roles: ["User"] });
  const result = await upsertPreference(
    createTenantDb({ db: stack.db, tenantId }),
    createTestUser({ id: 930, roles: ["User"], tenantId }),
    { tenantId, userId, notificationType, channel, enabled },
  );
  expect(result.isSuccess).toBe(true);
}

async function optedIn(notificationType: string, channel: string, caller = jobUserA) {
  const answer = await stack.dispatcher.query(
    DeliveryQueries.optedInUserIds,
    { notificationType, channel },
    caller,
  );
  return answer as { userIds: string[] };
}

describe("delivery:query:opted-in-user-ids", () => {
  test("lists only users with an enabled row for exactly that type and channel, in the caller's tenant", async () => {
    await setPreference(tenantA, "u-on", INVOICE_TYPE, "email", true);
    await setPreference(tenantA, "u-off", INVOICE_TYPE, "email", false);
    await setPreference(tenantA, "u-inapp-only", INVOICE_TYPE, "inApp", true);
    await setPreference(tenantA, "u-other-type", DIGEST_TYPE, "email", true);
    await setPreference(tenantB, "u-foreign", INVOICE_TYPE, "email", true);

    const result = await optedIn(INVOICE_TYPE, "email");
    expect(result.userIds).toEqual(["u-on"]);
  });

  test("returns unique user ids sorted ascending", async () => {
    await setPreference(tenantA, "sort-c", DIGEST_TYPE, "push", true);
    await setPreference(tenantA, "sort-a", DIGEST_TYPE, "push", true);
    await setPreference(tenantA, "sort-b", DIGEST_TYPE, "push", true);
    const result = await optedIn(DIGEST_TYPE, "push");
    expect(result.userIds).toEqual(["sort-a", "sort-b", "sort-c"]);
  });

  test("a row stored under a former name counts when no exact row exists", async () => {
    await setPreference(tenantA, "rename-only-former", FORMER_DIGEST_TYPE, "sms", true);
    const result = await optedIn(DIGEST_TYPE, "sms");
    expect(result.userIds).toEqual(["rename-only-former"]);
  });

  test("an exact disabled row beats an enabled former-name row, an exact enabled row beats a disabled one", async () => {
    await setPreference(tenantA, "rename-exact-off", FORMER_DIGEST_TYPE, "chat", true);
    await setPreference(tenantA, "rename-exact-off", DIGEST_TYPE, "chat", false);
    await setPreference(tenantA, "rename-exact-on", FORMER_DIGEST_TYPE, "chat", false);
    await setPreference(tenantA, "rename-exact-on", DIGEST_TYPE, "chat", true);
    const result = await optedIn(DIGEST_TYPE, "chat");
    expect(result.userIds).toEqual(["rename-exact-on"]);
  });

  test("a removed member keeps the preference row but is no longer listed, a remaining member is", async () => {
    const stayingId = "00000000-0000-4000-8000-000000000931";
    const removedId = "00000000-0000-4000-8000-000000000932";
    await setPreference(tenantA, stayingId, INVOICE_TYPE, "webhook", true);
    await setPreference(tenantA, removedId, INVOICE_TYPE, "webhook", true);
    expect((await optedIn(INVOICE_TYPE, "webhook")).userIds).toEqual([stayingId, removedId]);

    await stack.http.writeOk(
      TenantHandlers.removeMember,
      { userId: removedId, tenantId: tenantA },
      TestUsers.systemAdmin,
    );

    expect((await optedIn(INVOICE_TYPE, "webhook")).userIds).toEqual([stayingId]);
  });

  test("a choice for the whole category counts unless the notification has its own", async () => {
    await setPreference(tenantA, "cat-on", BRIEFING_CATEGORY, "email", true);
    await setPreference(tenantA, "cat-off", BRIEFING_CATEGORY, "email", false);
    await setPreference(tenantA, "cat-on-own-off", BRIEFING_CATEGORY, "email", true);
    await setPreference(tenantA, "cat-on-own-off", BRIEFING_TYPE, "email", false);
    await setPreference(tenantA, "cat-off-own-on", BRIEFING_CATEGORY, "email", false);
    await setPreference(tenantA, "cat-off-own-on", BRIEFING_TYPE, "email", true);
    expect((await optedIn(BRIEFING_TYPE, "email")).userIds).toEqual(["cat-off-own-on", "cat-on"]);
    // Same category, but this one never goes out by mail.
    expect((await optedIn(BELL_ONLY_TYPE, "email")).userIds).toEqual([]);
  });

  test("a team default reaches everyone who chose nothing, an own choice still wins", async () => {
    const admin = createTestUser({ id: 933, roles: ["TenantAdmin"], tenantId: tenantC });
    await seedTenantMembership(stack.db, { userId: "silent", tenantId: tenantC, roles: ["User"] });
    await setPreference(tenantC, "refuses", BRIEFING_CATEGORY, "email", false);
    const listed = () => optedIn(BRIEFING_TYPE, "email", createSystemUser(tenantC));
    expect((await listed()).userIds).toEqual([]);

    const stored = await upsertPolicy(createTenantDb({ db: stack.db, tenantId: tenantC }), admin, {
      tenantId: tenantC,
      category: "daily-briefing",
      channel: "email",
      mode: "immediate",
      locked: false,
      setByUserId: admin.id,
    });
    expect(stored.isSuccess).toBe(true);
    expect((await listed()).userIds).toEqual(["silent"]);
  });

  test("explicitOptInOnly leaves out members who get a cataloged notification only by team default", async () => {
    const admin = createTestUser({ id: 935, roles: ["TenantAdmin"], tenantId: tenantE });
    await seedTenantMembership(stack.db, { userId: "quiet", tenantId: tenantE, roles: ["User"] });
    await setPreference(tenantE, "ordered", BRIEFING_TYPE, "email", true);
    const stored = await upsertPolicy(createTenantDb({ db: stack.db, tenantId: tenantE }), admin, {
      tenantId: tenantE,
      category: "daily-briefing",
      channel: "email",
      mode: "immediate",
      locked: false,
      setByUserId: admin.id,
    });
    expect(stored.isSuccess).toBe(true);
    const caller = createSystemUser(tenantE);

    expect((await optedIn(BRIEFING_TYPE, "email", caller)).userIds).toEqual(["ordered", "quiet"]);
    const explicit = await stack.dispatcher.query(
      DeliveryQueries.optedInUserIds,
      { notificationType: BRIEFING_TYPE, channel: "email", explicitOptInOnly: true },
      caller,
    );
    expect(explicit).toEqual({ userIds: ["ordered"] });
  });

  test("a notification for some roles lists only members holding one of them, whatever they chose", async () => {
    await seedTenantMembership(stack.db, {
      userId: "boss",
      tenantId: tenantD,
      roles: ["TenantAdmin"],
    });
    await seedTenantMembership(stack.db, { userId: "seller", tenantId: tenantD, roles: ["User"] });
    await setPreference(tenantD, "seller-with-old-choice", ADMIN_DIGEST_TYPE, "email", true);

    const result = await optedIn(ADMIN_DIGEST_TYPE, "email", createSystemUser(tenantD));

    expect(result.userIds).toEqual(["boss"]);
  });

  test.each(["operator", "address"])(
    "a notification with audience %s lists no members",
    async (audience) => {
      await seedTenantMembership(stack.db, {
        userId: `member-${audience}`,
        tenantId: tenantE,
        roles: ["TenantAdmin"],
      });

      const result = await optedIn(
        `app:notify:${audience}-note`,
        "email",
        createSystemUser(tenantE),
      );

      expect(result.userIds).toEqual([]);
    },
  );

  test("a wildcard row never counts as opt-in and the wildcard is refused as a type", async () => {
    await setPreference(tenantA, "wild-user", "*", "wildchan", true);
    await expect(optedIn("*", "wildchan")).rejects.toThrow();
    expect((await optedIn(INVOICE_TYPE, "wildchan")).userIds).toEqual([]);
  });

  test("a former name asked for resolves to the current type", async () => {
    await setPreference(tenantA, "former-ask", DIGEST_TYPE, "formerchan", true);
    expect((await optedIn(FORMER_DIGEST_TYPE, "formerchan")).userIds).toEqual(["former-ask"]);
  });

  test("a TenantAdmin is refused, the query is job-only", async () => {
    const res = await stack.http.query(
      DeliveryQueries.optedInUserIds,
      { notificationType: INVOICE_TYPE, channel: "email" },
      tenantAdminA,
    );
    expect(res.status).toBe(403);
  });
});
