import { describe, expect, test } from "bun:test";
import { executeRawQuery, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  ANONYMOUS_USER_ID,
  createSystemUser,
  defineFeature,
  SYSTEM_USER_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  colleagueOf,
  emptyStackBeforeEachTest,
  outcomeOf,
  setupTestStackForSuite,
  storedEvents,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { storedTenant } from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createUserFeature } from "../feature.ts";
import { userTable } from "../schema/user.ts";
import { seedUser } from "../seeding.ts";
import { UserErrors, UserHandlers, UserQueries } from "../web/constants.ts";
import { signedInAs, strangerWith, systemAdmin, userApi } from "./user-stage.ts";

const globalAccessFeature = defineFeature("user-global-access-probe", (r) => {
  r.queryHandler({
    name: "read",
    schema: z.object({ id: z.string() }),
    access: { roles: ["User"] },
    handler: async (query, ctx) =>
      (await ctx.db.global(userTable).fetchOne({ id: query.payload.id })) ?? null,
  });
  r.writeHandler({
    name: "write-without-hatch",
    schema: z.object({}),
    access: { roles: ["User"] },
    handler: async (_event, ctx) => {
      const accessor = ctx.db.global(userTable);
      // @ts-expect-error executor-only brand — userTable's managed write methods
      // are type-hidden through db.global(); the runtime object still carries
      // them, so the escapeHatch gate below is the actual enforcement.
      const row = await accessor.insertOne({ displayName: "hack", email: "hack@example.com" });
      return { isSuccess: true as const, data: row };
    },
  });
});

const configResolver = createConfigResolver();
const stack = setupTestStackForSuite(() => ({
  features: [...identityFeatures(), globalAccessFeature],
  extraContext: ({ registry }) => ({
    configResolver,
    configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
  }),
}));
emptyStackBeforeEachTest(stack);
const users = userApi(stack);

const storedUsers = (where = {}) => selectMany(stack.db, userTable, where);

describe("creating a user", () => {
  test("lets the user read the own profile, without the password hash", async () => {
    const id = await users.create("marc@example.com", {
      displayName: "Marc",
      passwordHash: "must-stay-hidden",
    });

    const profile = await users.me(id);

    expect(profile).toMatchObject({ id, email: "marc@example.com", displayName: "Marc" });
    expect(profile["locale"] ?? null).toBeNull();
    expect(profile).not.toHaveProperty("passwordHash");
    expect(await storedUsers()).toMatchObject([{ passwordHash: "must-stay-hidden" }]);
  });

  test.each([
    ["the locale as sent", { locale: "de" }, { locale: "de" }],
    ["the locale tag in canonical form", { locale: "DE-AT" }, { locale: "de-AT" }],
    ["the email in lowercase", { email: "Max.M@Firma.DE" }, { email: "max.m@firma.de" }],
  ])("stores %s", async (_what, sent, stored) => {
    expect(await users.me(await users.create("max@example.com", sent))).toMatchObject(stored);
  });

  test.each([
    ["the same case", "dup@firma.de"],
    ["another case", "DUP@Firma.de"],
  ])("refuses a taken email in %s", async (_case, email) => {
    await users.create("dup@firma.de");
    const details = { reason: UserErrors.emailAlreadyExists };
    expect(await users.createRefusal({ email })).toMatchObject({ httpStatus: 409, details });
  });

  test.each(["User", "TenantAdmin"])("is denied to the role %s", async (role) => {
    const refusal = await users.createRefusal({ email: "evil@example.com" }, strangerWith(role));
    expect(refusal.code).toBe("access_denied");
    expect(await storedUsers()).toEqual([]);
  });

  // Both requests can pass the pre-flight check; email-unique.integration.test.ts proves which
  // constraint then decides.
  test("twice at once with one email: the loser gets a clean refusal, not a 500", async () => {
    const racer = { email: "concurrent@example.com", displayName: "Racer" };
    const race = [racer, racer].map((user) =>
      stack.http.write(UserHandlers.create, user, systemAdmin).then(outcomeOf),
    );
    expect((await Promise.all(race)).sort()).toEqual([
      "200",
      `409 ${UserErrors.emailAlreadyExists}`,
    ]);
  });
});

// Every query handler is reachable over POST /api/query, and this one answers with the raw row.
describe("find-for-auth", () => {
  const payload = { email: "auth-lookup@example.com" };

  test("is denied to a SystemAdmin over HTTP, the password hash does not leak", async () => {
    await users.create(payload.email, { passwordHash: "must-never-leave-the-server" });
    const response = await stack.http.query(UserQueries.findForAuth, payload, systemAdmin);
    expect(response.status).toBe(403);
    const body = await response.text();
    expect(body).toContain("access_denied");
    expect(body).not.toContain("must-never-leave-the-server");
  });

  test("finds the user for a system caller of any tenant", async () => {
    const id = await users.create(payload.email);
    const system = createSystemUser(testTenantId(99));
    const found = await stack.dispatcher.query(UserQueries.findForAuth, payload, system);
    expect(found).toMatchObject({ id });
  });
});

describe("updating a user", () => {
  test("users change their own display name and locale, stored in canonical form", async () => {
    const id = await users.create("editor@example.com", { displayName: "Before" });
    await users.update(id, { displayName: "After", locale: "en" }, signedInAs(id));
    expect(await users.me(id)).toMatchObject({ displayName: "After", locale: "en" });
    await users.update(id, { locale: "DE-AT" }, signedInAs(id));
    expect(await users.me(id)).toMatchObject({ displayName: "After", locale: "de-AT" });
  });

  test("users cannot change their own email", async () => {
    const id = await users.create("locked@example.com");
    const refusal = await users.updateRefusal(id, { email: "new@example.com" }, signedInAs(id));
    expect(refusal.details).toMatchObject({ reason: "field_access_denied" });
    expect(await storedUsers()).toMatchObject([{ email: "locked@example.com" }]);
  });

  test("users cannot change someone else's profile", async () => {
    const id = await users.create("victim@example.com");
    const refusal = await users.updateRefusal(id, { displayName: "Pwned" }, strangerWith("User"));
    expect(refusal.details).toMatchObject({ reason: UserErrors.cannotEditOtherUser });
    expect(await users.detail(id)).toMatchObject({ displayName: "Max" });
  });

  // The boot validator does not check that an entityEdit screen has these two handlers.
  test("the edit screen loads by detail, saves by update and loads the change", async () => {
    const id = await users.create("roundtrip@example.com", { displayName: "Before" });
    const { displayName, version } = await users.detail(id);
    expect(displayName).toBe("Before");
    const save = { id, version, changes: { displayName: "After" } };
    await stack.http.writeOk(UserHandlers.update, save, systemAdmin);
    expect(await users.detail(id)).toMatchObject({ displayName: "After" });
  });
});

describe("detail and list", () => {
  test("show a SystemAdmin every user", async () => {
    const id = await users.create("target@example.com");
    const other = await users.create("other@example.com");
    expect(await users.detail(id)).toMatchObject({ id, email: "target@example.com" });
    expect((await users.list()).map((row) => row["id"]).sort()).toEqual([id, other].sort());
  });

  test("never hand the password hash to a SystemAdmin, neither by me, detail nor list", async () => {
    const id = await users.create("hash@example.com", { passwordHash: "secret-hash" });
    const answers = [
      await users.me(id, { roles: ["SystemAdmin"] }),
      await users.detail(id),
      await users.list(),
    ];
    expect(JSON.stringify(answers)).not.toContain("secret-hash");
    expect(JSON.stringify(answers)).not.toContain("passwordHash");
  });

  test.each(["Admin", "TenantAdmin", "User"])("are denied to the role %s", async (role) => {
    const id = await users.create("target@example.com");
    const caller = strangerWith(role);
    const detail = await stack.http.query(UserQueries.detail, { id }, caller);
    const list = await stack.http.query(UserQueries.list, {}, caller);
    expect([detail.status, list.status]).toEqual([403, 403]);
  });
});

describe("the tenants label of detail and list", () => {
  const labelOf = async (id: string) =>
    (await users.list()).find((row) => row["id"] === id)?.["tenants"];

  test("names every active membership with its roles, and is empty without one", async () => {
    const userId = await users.create("multi@example.com");
    const without = await users.create("none@example.com");
    const alpha = await storedTenant(stack, "Tenant Alpha");
    const beta = await storedTenant(stack, "Tenant Beta");
    await seedTenantMembership(stack.db, { userId, tenantId: alpha, roles: ["TenantAdmin"] });
    await seedTenantMembership(stack.db, { userId, tenantId: beta, roles: [] });

    const labels = String(await labelOf(userId)).split(", ");
    expect(labels.sort()).toEqual(["Tenant Alpha (TenantAdmin)", "Tenant Beta"]);
    expect(await labelOf(without)).toBe("");
  });

  describe("with encrypted personal data", () => {
    subjectKeysForEachTest();

    test("joins the plaintext tenant names, sorted", async () => {
      const userId = await users.create("label@example.com");
      for (const name of ["Zulu Works", "Alpha Holding"]) {
        const tenant = { key: name.toLowerCase().replace(" ", "-"), name };
        const { id: tenantId } = await stack.http.writeOk<{ id: string }>(
          TenantHandlers.create,
          tenant,
          systemAdmin,
        );
        await seedTenantMembership(stack.db, { userId, tenantId, roles: ["User"] });
      }
      expect(await labelOf(userId)).toBe("Alpha Holding (User), Zulu Works (User)");
    });
  });

  describe("without the tenant feature", () => {
    const bare = setupTestStackForSuite(() => ({ features: [createUserFeature()] }));

    test("stays empty, no membership is looked up", async () => {
      const { create, list, detail } = userApi(bare);
      const id = await create("label@example.com");
      expect(await list()).toMatchObject([{ id, tenants: "" }]);
      const loaded = await detail(id);
      expect([loaded["id"], loaded["tenants"] ?? ""]).toEqual([id, ""]);
    });
  });

  describe("when the membership lookup fails", () => {
    const broken = setupTestStackForSuite(() => ({ features: identityFeatures() }));

    test("the error surfaces instead of an empty label", async () => {
      const id = await userApi(broken).create("label@example.com");
      const statuses = async () => {
        const list = await broken.http.query(UserQueries.list, {}, systemAdmin);
        const detail = await broken.http.query(UserQueries.detail, { id }, systemAdmin);
        return [list.status, detail.status];
      };
      expect(await statuses()).toEqual([200, 200]);
      await executeRawQuery(broken.db, "DROP TABLE read_tenant_memberships", []);
      expect(await statuses()).toEqual([500, 500]);
    });
  });
});

describe("me", () => {
  const zoneOf = async (id: string, tenantId: string, timezone?: string) =>
    (await users.me(id, { tenantId, timezone }))["effectiveTimeZone"];

  test("the own time zone wins over the tenant's, that one over the default", async () => {
    const id = await users.create("tz@example.com");
    const admin = userOfNewTenant(["Admin"]);
    expect(await zoneOf(id, admin.tenantId, "America/New_York")).toBe("America/New_York");
    expect(await zoneOf(id, admin.tenantId)).toBe("Europe/Berlin");

    const zone = { key: "tenant:config:timezone", value: "Asia/Tokyo" };
    await stack.http.writeOk("config:write:set", zone, admin);
    expect(await zoneOf(id, admin.tenantId)).toBe("Asia/Tokyo");
    expect(await zoneOf(id, admin.tenantId, "America/New_York")).toBe("America/New_York");
  });

  test("is null for a caller id that is no uuid", async () => {
    expect(await stack.http.queryOk(UserQueries.me, {}, signedInAs(ANONYMOUS_USER_ID))).toBeNull();
  });
});

describe("ctx.db.global(userTable)", () => {
  const reader = colleagueOf(userOfNewTenant(), ["User"]);

  test("reads a user from any tenant", async () => {
    const id = await users.create("global-read@example.com");
    const row = await stack.http.queryOk("user-global-access-probe:query:read", { id }, reader);
    expect(row).toMatchObject({ id, email: "global-read@example.com" });
  });

  test("refuses a write without escapeHatch", async () => {
    const write = "user-global-access-probe:write:write-without-hatch";
    expect((await stack.http.writeErr(write, {}, reader)).code).toBe("access_denied");
    expect(await storedUsers()).toEqual([]);
  });
});

describe("seedUser", () => {
  const seed = (values = {}) =>
    seedUser(stack.db, { email: "carol@example.com", displayName: "Carol", ...values });
  const userEvents = () => storedEvents(stack.db, { aggregateType: "user" });

  test("writes the row and its created event as the system user", async () => {
    const { id } = await seed({ passwordHash: "$argon2id$test-hash" });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const values = { email: "carol@example.com", displayName: "Carol" };
    expect(await storedUsers()).toMatchObject([
      { id, ...values, passwordHash: "$argon2id$test-hash", insertedById: SYSTEM_USER_ID },
    ]);
    expect(await userEvents()).toMatchObject([
      { type: "user.created", aggregateId: id, payload: values },
    ]);
  });

  test("a second call with the same email returns the first user unchanged", async () => {
    const first = await seed();
    expect(await seed({ displayName: "Carol Updated" })).toEqual(first);
    expect(await storedUsers()).toMatchObject([{ displayName: "Carol" }]);
    expect((await userEvents()).map(({ type }) => type)).toEqual(["user.created"]);
  });

  test("a user without a password (e.g. from SSO) has no hash", async () => {
    await seed();
    expect(await storedUsers()).toMatchObject([{ passwordHash: null }]);
  });

  test("sets emailVerified on an already seeded user, as an event", async () => {
    const first = await seed();
    expect(await storedUsers()).toMatchObject([{ emailVerified: false }]);
    expect(await seed({ emailVerified: true })).toEqual(first);
    expect(await storedUsers()).toMatchObject([{ emailVerified: true }]);
    expect((await userEvents()).map(({ type }) => type)).toEqual(["user.created", "user.updated"]);
  });
});
