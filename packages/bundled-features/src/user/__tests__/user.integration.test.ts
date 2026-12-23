import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import {
  expectErrorIncludes,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createConfigFeature } from "../../config/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../feature.ts";
import { userTable } from "../schema/user.ts";
import { softDeleteUserViaEventStore } from "../testing.ts";
import { UserErrors, UserHandlers, UserQueries } from "../web/constants.ts";

const systemAdmin = TestUsers.systemAdmin;
const userFeature = createUserFeature();

const stack = setupTestStackForSuite(() => ({
  features: [userFeature, createConfigFeature(), createTenantFeature()],
}));

beforeEach(async () => {
  await resetTestTables(stack.db, [userTable, eventsTable]);
});

// Helper: create a user as SystemAdmin and return its id.
async function seedUser(overrides: {
  email: string;
  displayName: string;
  passwordHash?: string;
  roles?: readonly string[];
}): Promise<{ id: string }> {
  const res = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    {
      passwordHash: "seeded-hash",
      ...overrides,
    },
    systemAdmin,
  );
  return { id: res.id };
}

type Row = Record<string, unknown>;
type ErrorBody = { error?: { code?: string; details?: { reason?: string } } };
type WriteBody = ErrorBody & { isSuccess: boolean };

const signedInAs = (id: string | number, roles: string[] = ["User"]) =>
  createTestUser({ id, roles });

const me = (userId: string | number) =>
  stack.http.queryOk<Row>(UserQueries.me, {}, signedInAs(userId));

const detail = (id: string) => stack.http.queryOk<Row>(UserQueries.detail, { id }, systemAdmin);

// Update payload carrying the version the row has right now.
const changeOf = async (id: string, changes: Row) => ({
  id,
  version: (await detail(id))["version"],
  changes,
});

const seedSystemAdmin = (email: string, displayName: string) =>
  seedUser({ email, displayName, roles: ["SystemAdmin"] });

async function expectRefused(
  res: Response,
  status: number,
  code: string,
  reason?: string,
): Promise<void> {
  expect(res.status).toBe(status);
  const body = (await res.json()) as ErrorBody;
  expect(body.error?.code).toBe(code);
  if (reason !== undefined) expect(body.error?.details?.reason).toBe(reason);
}

const expectLastAdminConflict = (res: Response) =>
  expectRefused(res, 409, "conflict", UserErrors.cannotDemoteLastSystemAdmin);

// --- Scenario 1: SystemAdmin creates user, me query returns correct data ---

describe("scenario 1: create + me", () => {
  test("SystemAdmin creates a user, user sees their own profile via me", async () => {
    const created = await seedUser({
      email: "marc@example.com",
      displayName: "Marc",
      passwordHash: "secret-hash",
    });

    const profile = await me(created.id);

    expect(profile).toMatchObject({
      id: created.id,
      email: "marc@example.com",
      displayName: "Marc",
    });
    // No entity-level default — client didn't send a locale, so it stays unset.
    expect(profile["locale"] == null).toBe(true);
  });

  test.each<[string, string, string, string, string]>([
    [
      "locale sent by the client is persisted and returned via me",
      "locale@example.com",
      "Locale User",
      "de",
      "de",
    ],
    [
      "create stores the locale tag in canonical form",
      "locale-canonical@example.com",
      "Canonical Locale",
      "DE-AT",
      "de-AT",
    ],
  ])("%s", async (_title, email, displayName, sent, stored) => {
    const created = await stack.http.writeOk<{ id: number }>(
      UserHandlers.create,
      { email, displayName, passwordHash: "seeded-hash", locale: sent },
      systemAdmin,
    );

    expect((await me(created.id))["locale"]).toBe(stored);
  });

  test("create stores the email in lowercase", async () => {
    const created = await seedUser({
      email: "Max.Muster@Firma.DE",
      displayName: "Max Muster",
    });

    expect((await me(created.id))["email"]).toBe("max.muster@firma.de");
  });

  test.each<[string, string, string]>([
    ["duplicate email is rejected", "dup@example.com", "dup@example.com"],
    ["duplicate email in another case is rejected", "dup@firma.de", "DUP@Firma.de"],
  ])("%s", async (_title, first, second) => {
    await seedUser({ email: first, displayName: "First" });
    const error = await stack.http.writeErr(
      UserHandlers.create,
      { email: second, displayName: "Second" },
      systemAdmin,
    );
    expectErrorIncludes(error, UserErrors.emailAlreadyExists);
  });

  test.each<[string, number, string, string, string]>([
    ["normal user cannot create another user", 42, "User", "evil@example.com", "Evil"],
    [
      "TenantAdmin cannot create user",
      8888,
      "TenantAdmin",
      "tenantadmin-user-create@example.com",
      "Denied",
    ],
  ])("%s", async (_title, id, role, email, displayName) => {
    const error = await stack.http.writeErr(
      UserHandlers.create,
      { email, displayName },
      signedInAs(id, [role]),
    );
    expectErrorIncludes(error, "access_denied");
  });

  // The pre-flight fetchOne alone can't decide a genuine race
  // (both requests can see "no duplicate" before either commits); this
  // fires two real concurrent HTTP creates and checks the loser still
  // gets a clean 4xx, never an unhandled 500. The DB-constraint-level
  // proof (which layer actually catches the race, and that it's the
  // blind-index column doing it) lives in
  // email-unique-blind-index.integration.test.ts — this test's job is
  // narrower: no request may 500 no matter who wins.
  test("two concurrent creates with the same email: loser gets a clean 4xx, not a 500", async () => {
    const email = "concurrent@example.com";
    const [resA, resB] = await Promise.all([
      stack.http.write(UserHandlers.create, { email, displayName: "Racer A" }, systemAdmin),
      stack.http.write(UserHandlers.create, { email, displayName: "Racer B" }, systemAdmin),
    ]);

    const bodyA = (await resA.json()) as { isSuccess: boolean };
    const bodyB = (await resB.json()) as { isSuccess: boolean };
    const successes = [bodyA, bodyB].filter((b) => b.isSuccess === true);
    const failures = [
      { status: resA.status, body: bodyA },
      { status: resB.status, body: bodyB },
    ].filter((r) => r.body.isSuccess === false);

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    const loser = failures[0];
    if (!loser) throw new Error("expected exactly one failing response");
    expect(loser.status).toBeGreaterThanOrEqual(400);
    expect(loser.status).toBeLessThan(500);
  });
});

// --- Scenario 2: field-level read access hides passwordHash ---

describe("scenario 2: field-level read access", () => {
  test("user profile does not expose passwordHash via me", async () => {
    const created = await seedUser({
      email: "secret@example.com",
      displayName: "Secret",
      passwordHash: "must-stay-hidden",
    });

    expect(await me(created.id)).not.toHaveProperty("passwordHash");
    // Sanity: the value is actually stored, just hidden from this role
    const [row] = await selectMany(stack.db, userTable);
    expect((row as { passwordHash: string }).passwordHash).toBe("must-stay-hidden");
  });
});

// --- find-for-auth is system-only: it returns the raw row incl. passwordHash,
// and every query handler is reachable via POST /api/query — so even a
// SystemAdmin (assignable app role) must be denied over HTTP. ---

describe("scenario 2b: find-for-auth is system-only", () => {
  test("SystemAdmin over HTTP is denied — passwordHash must not leak", async () => {
    await seedUser({
      email: "auth-lookup@example.com",
      displayName: "AuthLookup",
      passwordHash: "must-never-leave-the-server",
    });

    const res = await stack.http.queryWithHeaders(
      UserQueries.findForAuth,
      { email: "auth-lookup@example.com" },
      systemAdmin,
      {},
    );

    expect(res.status).toBeGreaterThanOrEqual(400);
    const body = await res.text();
    expect(body).toContain("access_denied");
    expect(body).not.toContain("must-never-leave-the-server");
  });

  // The "system" role reaches find-for-auth from any tenant — user rows are
  // tenant-agnostic identity records, not scoped to the caller's own tenant.
  test("system caller from a different tenant still resolves the user", async () => {
    const created = await seedUser({
      email: "cross-tenant@example.com",
      displayName: "CrossTenant",
      passwordHash: "cross-tenant-hash",
    });

    const foreignSystemCaller = createSystemUser(testTenantId(99));
    const result = await stack.dispatcher.query(
      UserQueries.findForAuth,
      { email: "cross-tenant@example.com" },
      foreignSystemCaller,
    );

    expect(result).toMatchObject({ id: created.id });
  });
});

// --- Scenario 3: user edits own profile, email/passwordHash are system-locked ---

describe("scenario 3: self-update + field-level write access", () => {
  test("user can change their own displayName + locale", async () => {
    const created = await seedUser({ email: "editor@example.com", displayName: "Before" });

    await stack.http.writeOk(
      UserHandlers.update,
      { id: created.id, changes: { displayName: "After", locale: "en" }, version: 1 },
      signedInAs(created.id),
    );

    expect(await me(created.id)).toMatchObject({ displayName: "After", locale: "en" });
  });

  test("update stores the locale tag in canonical form", async () => {
    const created = await seedUser({ email: "canonical-edit@example.com", displayName: "Before" });

    await stack.http.writeOk(
      UserHandlers.update,
      { id: created.id, changes: { locale: "DE-AT" }, version: 1 },
      signedInAs(created.id),
    );

    expect((await me(created.id))["locale"]).toBe("de-AT");
  });

  test("user cannot change their own email (field-level write-locked to system)", async () => {
    const created = await seedUser({ email: "locked@example.com", displayName: "Locked" });

    const error = await stack.http.writeErr(
      UserHandlers.update,
      { id: created.id, changes: { email: "changed@example.com" }, version: 1 },
      signedInAs(created.id),
    );
    expectErrorIncludes(error, "field_access_denied");

    // Email is unchanged in the DB
    const [row] = await selectMany(stack.db, userTable);
    expect((row as { email: string }).email).toBe("locked@example.com");
  });

  test("user cannot update someone else's profile", async () => {
    const victim = await seedUser({ email: "victim@example.com", displayName: "Victim" });

    const error = await stack.http.writeErr(
      UserHandlers.update,
      { id: victim.id, changes: { displayName: "Pwned" }, version: 1 },
      signedInAs(victim.id + 1000),
    );
    expectErrorIncludes(error, UserErrors.cannotEditOtherUser);
  });
});

// --- Scenario 4: detail + list are SystemAdmin-only ---

describe("scenario 4: detail + list access", () => {
  test("SystemAdmin can fetch any user via detail", async () => {
    const target = await seedUser({ email: "target@example.com", displayName: "Target" });

    expect(await detail(target.id)).toMatchObject({ id: target.id, email: "target@example.com" });
  });

  test.each<[string, number, string, string]>([
    ["tenant Admin (role leak guard)", 9999, "Admin", "other@example.com"],
    ["TenantAdmin", 9998, "TenantAdmin", "tenantadmin-target@example.com"],
    ["normal user", 2001, "User", "normal-target@example.com"],
  ])("%s cannot fetch arbitrary users via detail", async (_who, id, role, email) => {
    const target = await seedUser({ email, displayName: "Target" });

    const res = await stack.http.query(
      UserQueries.detail,
      { id: target.id },
      signedInAs(id, [role]),
    );
    expect(res.status).toBe(403);
  });

  test("list returns users (SystemAdmin only)", async () => {
    await seedUser({ email: "a@example.com", displayName: "A" });
    await seedUser({ email: "b@example.com", displayName: "B" });

    const result = await stack.http.queryOk<{ rows: Row[] }>(UserQueries.list, {}, systemAdmin);

    expect(result.rows.length).toBeGreaterThanOrEqual(2);
  });

  test("list enriches rows with a `tenants` label built from active memberships", async () => {
    const tenantA = "10000000-0000-4000-8000-0000000000a1" as TenantId;
    const tenantB = "10000000-0000-4000-8000-0000000000b1" as TenantId;
    await seedTenant(stack.db, { id: tenantA, key: "tenants-col-a", name: "Tenant Alpha" });
    await seedTenant(stack.db, { id: tenantB, key: "tenants-col-b", name: "Tenant Beta" });

    const withMemberships = await seedUser({
      email: "multi-tenant-user@example.com",
      displayName: "Multi Tenant User",
    });
    const withoutMemberships = await seedUser({
      email: "no-tenant-user@example.com",
      displayName: "No Tenant User",
    });

    await seedTenantMembership(stack.db, {
      userId: withMemberships.id,
      tenantId: tenantA,
      roles: ["TenantAdmin"],
    });
    await seedTenantMembership(stack.db, {
      userId: withMemberships.id,
      tenantId: tenantB,
      roles: [],
    });

    const result = await stack.http.queryOk<{ rows: Row[] }>(UserQueries.list, {}, systemAdmin);

    const enrichedRow = result.rows.find((r) => r["id"] === withMemberships.id);
    const bareRow = result.rows.find((r) => r["id"] === withoutMemberships.id);
    if (!enrichedRow || !bareRow) throw new Error("expected both seeded users in the list result");

    // Membership order from the join isn't guaranteed — compare as a sorted
    // set of labels instead of a fixed-order string.
    const labels = String(enrichedRow["tenants"]).split(", ").sort();
    expect(labels).toEqual(["Tenant Alpha (TenantAdmin)", "Tenant Beta"].sort());

    // No memberships: empty string (renderer formats); not a hard-coded em-dash.
    expect(bareRow["tenants"]).toBe("");
  });

  test.each<[string, number, string]>([
    ["normal user", 2000, "User"],
    ["TenantAdmin", 2002, "TenantAdmin"],
    ["tenant Admin", 2003, "Admin"],
  ])("%s cannot list users", async (_who, id, role) => {
    const res = await stack.http.query(UserQueries.list, {}, signedInAs(id, [role]));
    expect(res.status).toBe(403);
  });
});

// --- Scenario 8 (575/1): entityEdit round-trip via convention QNs ---
//
// The boot-validator does not check that an entityEdit has a matching
// update/detail handler — the tenant feature closes this gap with its own
// scenario 8 (create -> detail -> update -> reload -> assert); user had no
// equivalent. Scenarios 3/4 exercise update and detail separately (update
// verified via the `me` query, detail verified as a read-only fetch) but
// never chain detail -> update -> detail the way the entityEdit screen
// actually drives its data — this is that missing round-trip proof.

describe("scenario 8: entityEdit round-trip via convention QNs", () => {
  test("user:query:user:detail + user:write:user:update round-trip (entityEdit save persists)", async () => {
    const created = await seedUser({ email: "roundtrip@example.com", displayName: "Before" });

    const loaded = await detail(created.id);
    expect(loaded["displayName"]).toBe("Before");

    await stack.http.writeOk(
      UserHandlers.update,
      { id: created.id, changes: { displayName: "After" }, version: loaded["version"] },
      systemAdmin,
    );

    expect((await detail(created.id))["displayName"]).toBe("After");
  });
});

describe("global role mutation and elevation guard", () => {
  test.each<[string, string, string, string[]]>([
    ["to SystemAdmin", "promotee@example.com", "Promotee", ["SystemAdmin"]],
    ["to multiple valid roles", "multirole@example.com", "MultiRole", ["User", "Editor"]],
  ])("SystemAdmin updates target user roles %s", async (_to, email, displayName, roles) => {
    const created = await seedUser({ email, displayName });

    await stack.http.writeOk(
      UserHandlers.update,
      await changeOf(created.id, { roles }),
      systemAdmin,
    );

    expect(parseRoles((await detail(created.id))["roles"])).toEqual(roles);
  });

  test("TenantAdmin gets 403 on global role mutation (HTTP level check)", async () => {
    const target = await seedUser({ email: "victim-role@example.com", displayName: "Target" });

    const res = await stack.http.write(
      UserHandlers.update,
      await changeOf(target.id, { roles: ["SystemAdmin"] }),
      signedInAs(8888, ["TenantAdmin"]),
    );

    await expectRefused(res, 403, "access_denied");
  });

  test.each<[string, string, string, string]>([
    ["TenantAdmin", "TenantAdmin", "tenant-admin-self@example.com", "TAdmin"],
    ["normal user", "User", "self-elevate@example.com", "SelfElevate"],
  ])(
    "%s gets 403 when attempting to assign global roles to self",
    async (_who, role, email, name) => {
      const self = await seedUser({ email, displayName: name });

      // Field-level write ACL on roles fires before handler elevation guard.
      const error = await stack.http.writeErr(
        UserHandlers.update,
        await changeOf(self.id, { roles: ["SystemAdmin"] }),
        signedInAs(self.id, [role]),
      );
      expectErrorIncludes(error, "field_access_denied");
      expect(error.httpStatus).toBe(403);
    },
  );

  test("normal user gets 403 when attempting to assign global roles to another user", async () => {
    const target = await seedUser({
      email: "target-user-roles@example.com",
      displayName: "Target",
    });

    const res = await stack.http.write(
      UserHandlers.update,
      await changeOf(target.id, { roles: ["SystemAdmin"] }),
      signedInAs(99999),
    );

    await expectRefused(res, 403, "access_denied");
  });

  test("elevation guard rejects unknown role assignment", async () => {
    const target = await seedUser({ email: "unknown-role@example.com", displayName: "Target" });

    const res = await stack.http.write(
      UserHandlers.update,
      await changeOf(target.id, { roles: ["SuperPowerUnknown"] }),
      systemAdmin,
    );

    await expectRefused(res, 403, "access_denied", UserErrors.roleElevationForbidden);
  });

  test("elevation guard rejects unknown role on user:create", async () => {
    const res = await stack.http.write(
      UserHandlers.create,
      { email: "unknown-role-create@example.com", displayName: "BadRole", roles: ["UnknownRole"] },
      systemAdmin,
    );

    await expectRefused(res, 403, "access_denied", UserErrors.roleElevationForbidden);
  });
});

describe("last active SystemAdmin protection", () => {
  test("refuses removing/demoting the last active SystemAdmin", async () => {
    const onlyAdmin = await seedSystemAdmin("only-admin@example.com", "OnlyAdmin");
    const demotion = await changeOf(onlyAdmin.id, { roles: ["User"] });

    // Demoting the only active SystemAdmin must fail with 409
    await expectLastAdminConflict(
      await stack.http.write(UserHandlers.update, demotion, systemAdmin),
    );

    // Now seed a second SystemAdmin
    const secondAdmin = await seedSystemAdmin("second-admin@example.com", "SecondAdmin");

    // Demoting onlyAdmin now succeeds (since secondAdmin remains active)
    await stack.http.writeOk(UserHandlers.update, demotion, systemAdmin);

    // But demoting secondAdmin must now fail (it's the only remaining active SystemAdmin)
    const res = await stack.http.write(
      UserHandlers.update,
      await changeOf(secondAdmin.id, { roles: ["User"] }),
      systemAdmin,
    );
    await expectLastAdminConflict(res);
  });

  test("refuses setting empty roles on the last active SystemAdmin", async () => {
    const onlyAdmin = await seedSystemAdmin("empty-roles-admin@example.com", "EmptyRolesAdmin");

    const res = await stack.http.write(
      UserHandlers.update,
      await changeOf(onlyAdmin.id, { roles: [] }),
      systemAdmin,
    );

    await expectLastAdminConflict(res);
  });

  test("non-role updates on the last active SystemAdmin succeed", async () => {
    const onlyAdmin = await seedSystemAdmin("non-role-admin@example.com", "InitialAdminName");

    await stack.http.writeOk(
      UserHandlers.update,
      await changeOf(onlyAdmin.id, { displayName: "UpdatedAdminName" }),
      systemAdmin,
    );

    expect((await detail(onlyAdmin.id))["displayName"]).toBe("UpdatedAdminName");
  });

  test("demoting a SystemAdmin succeeds when another active SystemAdmin still exists", async () => {
    // Extra active SystemAdmin so demoting the target is not a last-admin conflict.
    await seedSystemAdmin("the-system-admin@example.com", "TheAdmin");
    const targetAdmin = await seedSystemAdmin("second-admin@example.com", "SecondAdmin");

    await stack.http.writeOk(
      UserHandlers.update,
      await changeOf(targetAdmin.id, { roles: ["User", "Editor"] }),
      systemAdmin,
    );

    expect(parseRoles((await detail(targetAdmin.id))["roles"])).toEqual(["User", "Editor"]);
  });

  test("concurrent demotions of the last two SystemAdmins: one wins, one gets 409", async () => {
    // Repeated across fresh admin pairs: a single trial is a flaky regression
    // guard — measured ~25% of runs still land on 1 success/1×409 by pure
    // request-interleaving luck even with acquireNamespacedAdvisoryLock
    // removed from applyUserRolesUpdate. 10 independent trials push the
    // chance of missing a reintroduced race down to roughly 0.25^10.
    async function raceTwoAdminDemotions(trial: number): Promise<void> {
      // beforeEach only resets the table once per test, not per loop
      // iteration — without this, a demoted-loser leftover from a prior
      // trial would count as an "other active SystemAdmin" and mask the race.
      await resetTestTables(stack.db, [userTable, eventsTable]);
      const adminA = await seedSystemAdmin(`race-admin-a-${trial}@example.com`, "Race Admin A");
      const adminB = await seedSystemAdmin(`race-admin-b-${trial}@example.com`, "Race Admin B");

      const demoteA = await changeOf(adminA.id, { roles: ["User"] });
      const demoteB = await changeOf(adminB.id, { roles: ["User"] });

      const [resA, resB] = await Promise.all([
        stack.http.write(UserHandlers.update, demoteA, systemAdmin),
        stack.http.write(UserHandlers.update, demoteB, systemAdmin),
      ]);

      const outcomes = [
        { status: resA.status, body: (await resA.json()) as WriteBody },
        { status: resB.status, body: (await resB.json()) as WriteBody },
      ];
      const successes = outcomes.filter((o) => o.body.isSuccess === true);
      const failures = outcomes.filter((o) => o.body.isSuccess === false);

      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
      const loser = failures[0];
      if (!loser) throw new Error("expected exactly one failing demotion");
      expect(loser.status).toBe(409);
      expect(loser.body.error?.code).toBe("conflict");
      expect(loser.body.error?.details?.reason).toBe(UserErrors.cannotDemoteLastSystemAdmin);

      // Exactly one active SystemAdmin must remain among the two race targets.
      const stillAdmin = await Promise.all(
        [adminA.id, adminB.id].map(async (id) =>
          parseRoles((await detail(id))["roles"]).includes("SystemAdmin"),
        ),
      );
      expect(stillAdmin.filter(Boolean)).toHaveLength(1);
    }

    const trials = 10;
    for (let trial = 0; trial < trials; trial++) {
      await raceTwoAdminDemotions(trial);
    }
  });

  test("soft-deleted SystemAdmin does not count toward last-admin protection", async () => {
    const activeAdmin = await seedSystemAdmin("active-admin@example.com", "ActiveAdmin");
    const softDeletedAdmin = await seedSystemAdmin("deleted-admin@example.com", "DeletedAdmin");

    await softDeleteUserViaEventStore(stack.db, softDeletedAdmin.id);

    // Attempting to demote activeAdmin must fail with 409 because the other is deleted
    const res = await stack.http.write(
      UserHandlers.update,
      await changeOf(activeAdmin.id, { roles: ["User"] }),
      systemAdmin,
    );

    await expectLastAdminConflict(res);
  });
});
