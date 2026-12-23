import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { access, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectErrorIncludes,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  rolesOf,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeEnsureEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createConfigAccessor, createConfigFeature } from "../../config/index.ts";
import { type ConfigResolver, createConfigResolver } from "../../config/resolver.ts";
import { ConfigHandlers, ConfigQueries } from "../../config/web/constants.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { createTenantFeature } from "../feature.ts";
import { tenantInvitationEntity, tenantInvitationsTable } from "../invitation-table.ts";
import { tenantMembershipEntity } from "../membership-table.ts";
import { seedTenantMembership } from "../seeding.ts";
import { TenantHandlers, TenantQueries } from "../web/constants.ts";

// --- Setup ---
let resolver: ConfigResolver;

const systemAdmin = TestUsers.systemAdmin;
const tenantAdmin = createTestUser({ id: 2 });

const configFeature = createConfigFeature();
const tenantFeature = createTenantFeature();
const testEncryptionKey = randomBytes(32).toString("base64");

const stack = setupTestStackForSuite(() => {
  const encryption = createTestEnvelopeCipher(testEncryptionKey);
  resolver = createConfigResolver({ cipher: encryption });

  return {
    features: [configFeature, tenantFeature],
    extraContext: { configResolver: resolver, configEncryption: encryption },
  };
});
const TEST_TENANT_ID = "00000000-0000-4000-8000-000000000001";

type Row = Record<string, unknown>;
type Page = { rows: Row[]; nextCursor: string | null; total?: number };

const me = () => stack.http.queryOk<Row>(TenantQueries.me, {}, systemAdmin);
const ownTenantId = async () => (await me())["id"] as string;
const createTenant = (key: string, name: string) =>
  stack.http.writeOk(TenantHandlers.create, { key, name }, systemAdmin);
const listTenants = (payload: object = {}) =>
  stack.http.queryOk<Page>(TenantQueries.list, payload, systemAdmin);
const writeRoles = (handler: string) => rolesOf(stack.registry.getWriteHandler(handler)?.access);
const queryRoles = (handler: string) => rolesOf(stack.registry.getQueryHandler(handler)?.access);
const setConfig = (key: string, value: unknown, user: SessionUser) =>
  stack.http.writeOk(ConfigHandlers.set, { key, value }, user);
const setConfigErr = (key: string, value: unknown, user: SessionUser) =>
  stack.http.writeErr(ConfigHandlers.set, { key, value }, user);
const configValue = (key: string, user: SessionUser) =>
  createConfigAccessor(stack.registry, resolver, TEST_TENANT_ID, user.id, stack.db)(key);

// --- Scenario 1: SystemAdmin erstellt Tenant ---

describe("scenario 1: tenant.create", () => {
  test("SystemAdmin can create a tenant", async () => {
    // Explicit id so the following scenarios (tenant.me, update, disable) run
    // against THIS tenant — systemAdmin.tenantId is a fixed UUID in tests.
    const data = await stack.http.writeOk(
      TenantHandlers.create,
      { id: systemAdmin.tenantId, key: "acme", name: "ACME Corp" },
      systemAdmin,
    );
    expect(data!["data"]).toMatchObject({ key: "acme", name: "ACME Corp", isEnabled: true });
    expect(data!["isNew"]).toBe(true);
  });

  test("normal User cannot create a tenant", async () => {
    const error = await stack.http.writeErr(
      TenantHandlers.create,
      { key: "hacked", name: "Hacked" },
      tenantAdmin,
    );
    expectErrorIncludes(error, "access_denied");
  });
});

describe("scenario 2: tenant.me", () => {
  test("returns the current user's tenant", async () => {
    const tenant = await me();
    expect(tenant["key"]).toBe("acme");
    expect(tenant["name"]).toBe("ACME Corp");
  });

  test("returns null for non-existent tenant", async () => {
    const otherUser = createTestUser({ id: 99, tenantId: "00000000-0000-4000-8000-000000000999" });
    expect(await stack.http.queryOk(TenantQueries.me, {}, otherUser)).toBeNull();
  });
});

describe("scenario 3: tenant.update", () => {
  test("Admin can update tenant name", async () => {
    const data = await stack.http.writeOk(
      TenantHandlers.update,
      { id: await ownTenantId(), changes: { name: "ACME Corporation" }, version: 1 },
      tenantAdmin,
    );
    expect(data!["data"]).toMatchObject({ name: "ACME Corporation" });
    expect(data!["changes"]).toEqual({ name: "ACME Corporation" });
    expect(data!["isNew"]).toBe(false);
  });

  test("update handler requires TenantAdmin, Admin or SystemAdmin role", () => {
    expect(writeRoles(TenantHandlers.update)).toEqual([...access.admin]);
  });
});

describe("scenario 4: tenant.disable", () => {
  test("SystemAdmin can disable a tenant", async () => {
    const id = await ownTenantId();
    const data = await stack.http.writeOk(TenantHandlers.disable, { id }, systemAdmin);
    expect(data!["data"]).toMatchObject({ isEnabled: false });
  });

  test("disable handler requires SystemAdmin role", () => {
    expect(writeRoles(TenantHandlers.disable)).toEqual(["SystemAdmin"]);
  });

  test("SystemAdmin can re-enable a disabled tenant", async () => {
    const id = await ownTenantId();
    const data = await stack.http.writeOk(TenantHandlers.enable, { id }, systemAdmin);
    expect(data!["data"]).toMatchObject({ isEnabled: true });
  });

  test("enable handler requires SystemAdmin role", () => {
    expect(writeRoles(TenantHandlers.enable)).toEqual(["SystemAdmin"]);
  });
});

describe("scenario 5: tenant.list", () => {
  test("returns all tenants", async () => {
    await createTenant("beta", "Beta Inc");

    const result = await listTenants();
    expect(result.rows.length).toBeGreaterThanOrEqual(2);
    const keys = result.rows.map((r) => r["key"]);
    expect(keys).toContain("acme");
    expect(keys).toContain("beta");
  });

  test("list handler requires SystemAdmin role", () => {
    expect(queryRoles(TenantQueries.list)).toEqual(["SystemAdmin"]);
  });

  test("the team list declares the tenant-scoped entities it reads", () => {
    const declared = stack.registry.getQueryHandler(TenantQueries.teamList)?.liveEntities;
    expect(declared).toEqual([tenantMembershipEntity.name, tenantInvitationEntity.name]);
  });

  test("without totalCount the shape carries no total field", async () => {
    expect((await listTenants()).total).toBeUndefined();
  });

  test("total reflects the full match count, not capped by limit", async () => {
    await createTenant("gamma", "Gamma LLC");

    const expectedTotal = (await listTenants()).rows.length;
    expect(expectedTotal).toBeGreaterThanOrEqual(3);

    const paged = await listTenants({ limit: 1, totalCount: true });
    expect(paged.rows.length).toBe(1);
    expect(paged.total).toBe(expectedTotal);
  });
});

describe("scenario 6: config integration with tenant", () => {
  test("SystemAdmin sets smtpHost for tenant", async () => {
    await setConfig("tenant:config:smtp-host", "smtp.acme.com", systemAdmin);
    expect(await configValue("tenant:config:smtp-host", systemAdmin)).toBe("smtp.acme.com");
  });

  test("Admin cannot set smtpHost (only SystemAdmin)", async () => {
    const error = await setConfigErr("tenant:config:smtp-host", "smtp.hacked.com", tenantAdmin);
    expectErrorIncludes(error, "access_denied");
  });

  test("smtpPass is encrypted and accessible via ctx.config()", async () => {
    await setConfig("tenant:config:smtp-pass", "super-secret-pw", systemAdmin);
    expect(await configValue("tenant:config:smtp-pass", systemAdmin)).toBe("super-secret-pw");

    // Admin cannot see smtpPass in config.values (no read access)
    const values = await stack.http.queryOk<Row>(ConfigQueries.values, {}, tenantAdmin);
    expect(values["tenant:config:smtp-pass"]).toBeUndefined();
  });

  test("maxUsers is system-only, returns default 50", async () => {
    expect(await configValue("tenant:config:max-users", tenantAdmin)).toBe(50);
  });

  test.each<[string, SessionUser]>([
    ["maxUsers cannot be set by Admin (system-only)", tenantAdmin],
    ["maxUsers cannot be set by SystemAdmin either (system-only)", systemAdmin],
  ])("%s", async (_name, user) => {
    const error = await setConfigErr("tenant:config:max-users", 100, user);
    expectErrorIncludes(error, "config_key_is_system_only");
  });

  test("companyName: Tenant-Admin sets, all read", async () => {
    await setConfig("tenant:config:company-name", "ACME GmbH", tenantAdmin);
    expect(await configValue("tenant:config:company-name", tenantAdmin)).toBe("ACME GmbH");
  });

  test("locale: select with valid option succeeds, invalid option rejected", async () => {
    await setConfig("tenant:config:locale", "fr", tenantAdmin);
    expect(await configValue("tenant:config:locale", tenantAdmin)).toBe("fr");

    const invalid = await setConfigErr("tenant:config:locale", "klingon", tenantAdmin);
    expectErrorIncludes(invalid, "invalid_option");
  });

  test("timezone: defaults to Europe/Berlin when unset", async () => {
    expect(await configValue("tenant:config:timezone", tenantAdmin)).toBe("Europe/Berlin");
  });

  test("priceModel: system-only, defaults to basic, Admin cannot override", async () => {
    expect(await configValue("tenant:config:price-model", tenantAdmin)).toBe("basic");

    const error = await setConfigErr("tenant:config:price-model", "pro", tenantAdmin);
    expectErrorIncludes(error, "config_key_is_system_only");
  });
});

describe("scenario 7: access rules on handlers", () => {
  test("all handlers have correct access rules", () => {
    // "system" for seed migrations and ops tooling; "SystemAdmin" for UI operators
    expect(writeRoles(TenantHandlers.create)).toEqual(["system", "SystemAdmin"]);
    expect(writeRoles(TenantHandlers.update)).toEqual([...access.admin]);
    expect(writeRoles(TenantHandlers.disable)).toEqual(["SystemAdmin"]);
    // updateMemberRoles accepts "system" for seed migrations and ops tooling.
    // It also accepts access.admin ("TenantAdmin", "Admin", "SystemAdmin").
    expect(writeRoles(TenantHandlers.updateMemberRoles)).toEqual(["system", ...access.admin]);
    expect(queryRoles(TenantQueries.list)).toEqual(["SystemAdmin"]);
    expect(stack.registry.getQueryHandler(TenantQueries.me)?.access).toEqual({
      openToAll: {
        reason:
          "any signed-in user reads only their own active tenant; the query is scoped " +
          "to the caller's own tenantId",
      },
    });
  });
});

// --- Scenario 8: entityList/entityEdit convention QNs ---
//
// The SystemAdmin tenant-list/tenant-edit screens resolve data through the
// entity-suffixed convention QNs (tenant:query:tenant:{list,detail},
// tenant:write:tenant:update), which were added alongside the legacy
// tenant:query:list / tenant:write:update handlers. The boot-validator does NOT
// check that an entityEdit has a matching update/detail handler, so this is the
// only thing that proves the screens have a live data path. Literal QNs on
// purpose — they ARE the wire contract the renderer computes.

describe("scenario 8: entityList/entityEdit convention QNs", () => {
  test("tenant:query:tenant:list returns all tenants for SystemAdmin (systemScope)", async () => {
    const result = await stack.http.queryOk<Page>("tenant:query:tenant:list", {}, systemAdmin);
    // acme + beta exist from earlier scenarios — systemScope yields all tenants.
    expect(result.rows.length).toBeGreaterThanOrEqual(2);
    expect(result.rows.map((r) => r["key"])).toEqual(expect.arrayContaining(["acme", "beta"]));
  });

  test("tenant:query:tenant:detail + tenant:write:tenant:update round-trip (entityEdit save persists)", async () => {
    const created = await stack.http.writeOk(
      "tenant:write:create",
      { key: "delta", name: "Delta" },
      systemAdmin,
    );
    const id = (created!["data"] as Row)["id"] as string;
    const detail = () => stack.http.queryOk<Row>("tenant:query:tenant:detail", { id }, systemAdmin);

    // entityEdit loads the row via the detail QN, edits, then saves via update.
    const loaded = await detail();
    expect(loaded["name"]).toBe("Delta");

    await stack.http.writeOk(
      "tenant:write:tenant:update",
      { id, version: loaded["version"], changes: { name: "Delta GmbH" } },
      systemAdmin,
    );
    expect((await detail())["name"]).toBe("Delta GmbH");
  });

  test("the convention handlers are SystemAdmin-gated", () => {
    expect(queryRoles("tenant:query:tenant:list")).toEqual(["SystemAdmin"]);
    expect(queryRoles("tenant:query:tenant:detail")).toEqual(["SystemAdmin"]);
    expect(writeRoles("tenant:write:tenant:update")).toEqual(["SystemAdmin"]);
  });
});

// Privilege-escalation guard: platform-global/reserved roles must never be
// writable into a tenant membership, not even by a SystemAdmin — once present
// they merge flat into the session and grant cross-tenant authority. The
// forbidden-role check runs before any DB access, so these reject without the
// memberships table being mounted in this stack.
describe("scenario 9: membership role escalation guard", () => {
  const FORBIDDEN_ROLES = ["SystemAdmin", "system", "all", "anonymous"];

  test.each<[string, string]>([
    ["add-member rejects reserved/global roles even for SystemAdmin", TenantHandlers.addMember],
    [
      "update-member-roles rejects reserved/global roles even for SystemAdmin",
      TenantHandlers.updateMemberRoles,
    ],
  ])("%s", async (_name, handler) => {
    for (const role of FORBIDDEN_ROLES) {
      const err = await stack.http.writeErr(
        handler,
        { userId: systemAdmin.id, tenantId: systemAdmin.tenantId, roles: [role] },
        systemAdmin,
      );
      expectErrorIncludes(err, "access_denied");
    }
  });
});

class SubjectRecordingKms extends InMemoryKmsAdapter {
  requested: SubjectId[] = [];

  override async getKey(...args: Parameters<InMemoryKmsAdapter["getKey"]>) {
    this.requested.push(args[0]);
    return super.getKey(...args);
  }
}

describe("scenario 10: team:list userId filter and displayName sort", () => {
  const teamAdmin = createTestUser({ id: 10, tenantId: testTenantId(10), roles: ["TenantAdmin"] });
  const kms = new SubjectRecordingKms();
  let zoeId: string;

  beforeAll(async () => {
    // Configured before seeding so the rows are stored encrypted, as in production.
    configurePiiSubjectKms(kms);
    configureBlindIndexKey(randomBytes(32).toString("base64"));
    await unsafeEnsureEntityTable(stack.db, userEntity);

    for (const displayName of ["Zoe", "Anna"]) {
      const { id } = await seedUser(stack.db, {
        email: `${displayName.toLowerCase()}@example.com`,
        displayName,
      });
      await seedTenantMembership(stack.db, {
        userId: id,
        tenantId: teamAdmin.tenantId,
        roles: ["User"],
      });
      if (displayName === "Zoe") zoeId = id;
    }
    await seedRowViaEventStore(stack.db, tenantInvitationsTable, {
      tenantId: teamAdmin.tenantId,
      email: "invitee@example.com",
      role: "User",
      status: "pending",
      invitedBy: teamAdmin.id,
      expiresAt: Temporal.Now.instant().add({ hours: 1 }),
    });
  });

  afterAll(() => {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
  });

  const queryTeam = (payload: Record<string, unknown>) =>
    stack.http.queryOk<{
      rows: { userId: string | null; email: string | null; displayName: string | null }[];
      total?: number;
    }>(TenantQueries.teamList, { ...payload, totalCount: true }, teamAdmin);
  const userIdFilter = (value: unknown, op = "eq") => [{ field: "userId", op, value }];

  test("userId eq returns only that member, without pending invitations", async () => {
    expect((await queryTeam({})).total).toBe(3);
    const result = await queryTeam({ filters: userIdFilter(zoeId) });
    expect(result.rows.map((row) => row.userId)).toEqual([zoeId]);
    expect(result.total).toBe(1);
  });

  test("an empty userId list matches nobody", async () => {
    const result = await queryTeam({ filters: userIdFilter([], "in") });
    expect(result.rows).toEqual([]);
    expect(result.total).toBe(0);
  });

  test("a page sorted without names still carries the decrypted fields", async () => {
    const first = await queryTeam({ sort: "createdAt", sortDirection: "asc", limit: 1 });
    const last = await queryTeam({ sort: "createdAt", sortDirection: "desc", limit: 1 });
    expect(first.rows).toMatchObject([{ email: "zoe@example.com", displayName: "Zoe" }]);
    expect(first.total).toBe(3);
    expect(last.rows).toMatchObject([{ email: "invitee@example.com", displayName: null }]);
  });

  test("decrypts only the people whose names the result needs", async () => {
    kms.requested = [];
    await queryTeam({ sort: "createdAt", sortDirection: "asc", limit: 1 });
    expect(kms.requested).toEqual([{ kind: "user", userId: zoeId }]);

    kms.requested = [];
    await queryTeam({ filters: userIdFilter(zoeId) });
    expect(kms.requested).toEqual([{ kind: "user", userId: zoeId }]);

    kms.requested = [];
    const pending = await queryTeam({
      sort: "email",
      filters: [{ field: "status", op: "eq", value: "pending" }],
    });
    expect(pending.rows.map((row) => row.email)).toEqual(["invitee@example.com"]);
    expect(kms.requested).toHaveLength(1);
    expect(kms.requested).not.toContainEqual({ kind: "user", userId: zoeId });
  });

  test.each<[string, "asc" | "desc", (string | null)[]]>([
    ["sorts by displayName ascending, nameless rows last", "asc", ["Anna", "Zoe", null]],
    ["sorts by displayName descending, nameless rows last", "desc", ["Zoe", "Anna", null]],
  ])("%s", async (_name, sortDirection, expected) => {
    const result = await queryTeam({ sort: "displayName", sortDirection });
    expect(result.rows.map((row) => row.displayName)).toEqual(expected);
  });

  test.each<[string, Record<string, unknown>, (string | null)[]]>([
    ["searches email and name by default", { search: "example" }, ["Anna", "Zoe", null]],
    [
      "searchFields limits the search to the name",
      { search: "example", searchFields: ["displayName"] },
      [],
    ],
    ["searchFields still finds the name", { search: "zo", searchFields: ["displayName"] }, ["Zoe"]],
  ])("%s", async (_name, payload, expected) => {
    const result = await queryTeam({ ...payload, sort: "displayName", sortDirection: "asc" });
    expect(result.rows.map((row) => row.displayName)).toEqual(expected);
  });
});
