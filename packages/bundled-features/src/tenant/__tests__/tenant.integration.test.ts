import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { access } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectErrorIncludes,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  rolesOf,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createConfigAccessor, createConfigFeature } from "../../config/index.ts";
import { type ConfigResolver, createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { ConfigHandlers, ConfigQueries } from "../../config/web/constants.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { createTenantFeature } from "../feature.ts";
import { tenantInvitationEntity, tenantInvitationsTable } from "../invitation-table.ts";
import { tenantMembershipEntity } from "../membership-table.ts";
import { tenantEntity } from "../schema/tenant.ts";
import { seedTenantMembership } from "../seeding.ts";
import { TenantHandlers, TenantQueries } from "../web/constants.ts";

// --- Setup ---

let stack: TestStack;
let db: DbConnection;
let resolver: ConfigResolver;

const systemAdmin = TestUsers.systemAdmin;
const tenantAdmin = createTestUser({ id: 2 });

const configFeature = createConfigFeature();
const tenantFeature = createTenantFeature();
const testEncryptionKey = randomBytes(32).toString("base64");

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(testEncryptionKey);
  resolver = createConfigResolver({ cipher: encryption });

  stack = await setupTestStack({
    features: [configFeature, tenantFeature],
    extraContext: { configResolver: resolver, configEncryption: encryption },
  });
  db = stack.db;

  await unsafeCreateEntityTable(db, tenantEntity);
  await unsafePushTables(db, { configValuesTable });
});

afterAll(async () => {
  await stack.cleanup();
});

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
    expect(data!["data"]).toMatchObject({
      key: "acme",
      name: "ACME Corp",
      isEnabled: true,
    });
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

// --- Scenario 2: tenant.me ---

describe("scenario 2: tenant.me", () => {
  test("returns the current user's tenant", async () => {
    const tenant = await stack.http.queryOk<Record<string, unknown>>(
      TenantQueries.me,
      {},
      systemAdmin,
    );
    expect(tenant["key"]).toBe("acme");
    expect(tenant["name"]).toBe("ACME Corp");
  });

  test("returns null for non-existent tenant", async () => {
    const otherUser = createTestUser({ id: 99, tenantId: "00000000-0000-4000-8000-000000000999" });
    const result = await stack.http.queryOk(TenantQueries.me, {}, otherUser);
    expect(result).toBeNull();
  });
});

// --- Scenario 3: Admin updates Tenant-Stammdaten ---

describe("scenario 3: tenant.update", () => {
  test("Admin can update tenant name", async () => {
    const me = await stack.http.queryOk<Record<string, unknown>>(TenantQueries.me, {}, systemAdmin);
    const tenantId = me["id"] as string;

    const data = await stack.http.writeOk(
      TenantHandlers.update,
      { id: tenantId, changes: { name: "ACME Corporation" }, version: 1 },
      tenantAdmin,
    );
    expect(data!["data"]).toMatchObject({
      name: "ACME Corporation",
    });
    expect(data!["changes"]).toEqual({ name: "ACME Corporation" });
    expect(data!["isNew"]).toBe(false);
  });

  test("update handler requires TenantAdmin, Admin or SystemAdmin role", async () => {
    expect(rolesOf(stack.registry.getWriteHandler(TenantHandlers.update)?.access)).toEqual([
      ...access.admin,
    ]);
  });
});

// --- Scenario 4: SystemAdmin disables Tenant ---

describe("scenario 4: tenant.disable", () => {
  test("SystemAdmin can disable a tenant", async () => {
    const me = await stack.http.queryOk<Record<string, unknown>>(TenantQueries.me, {}, systemAdmin);
    const tenantId = me["id"] as string;

    const data = await stack.http.writeOk(TenantHandlers.disable, { id: tenantId }, systemAdmin);
    expect(data!["data"]).toMatchObject({
      isEnabled: false,
    });
  });

  test("disable handler requires SystemAdmin role", async () => {
    expect(rolesOf(stack.registry.getWriteHandler(TenantHandlers.disable)?.access)).toEqual([
      "SystemAdmin",
    ]);
  });

  test("SystemAdmin can re-enable a disabled tenant", async () => {
    const me = await stack.http.queryOk<Record<string, unknown>>(TenantQueries.me, {}, systemAdmin);
    const tenantId = me["id"] as string;

    const data = await stack.http.writeOk(TenantHandlers.enable, { id: tenantId }, systemAdmin);
    expect(data!["data"]).toMatchObject({
      isEnabled: true,
    });
  });

  test("enable handler requires SystemAdmin role", async () => {
    expect(rolesOf(stack.registry.getWriteHandler(TenantHandlers.enable)?.access)).toEqual([
      "SystemAdmin",
    ]);
  });
});

// --- Scenario 5: tenant.list ---

describe("scenario 5: tenant.list", () => {
  test("returns all tenants", async () => {
    await stack.http.writeOk(TenantHandlers.create, { key: "beta", name: "Beta Inc" }, systemAdmin);

    const result = await stack.http.queryOk<{
      rows: Record<string, unknown>[];
      nextCursor: string | null;
    }>(TenantQueries.list, {}, systemAdmin);

    expect(result.rows.length).toBeGreaterThanOrEqual(2);
    const keys = result.rows.map((r) => r["key"]);
    expect(keys).toContain("acme");
    expect(keys).toContain("beta");
  });

  test("list handler requires SystemAdmin role", async () => {
    expect(rolesOf(stack.registry.getQueryHandler(TenantQueries.list)?.access)).toEqual([
      "SystemAdmin",
    ]);
  });

  test("the team list declares the tenant-scoped entities it reads", () => {
    const declared = stack.registry.getQueryHandler(TenantQueries.teamList)?.liveEntities;
    expect(declared).toEqual([tenantMembershipEntity.name, tenantInvitationEntity.name]);
  });

  test("without totalCount the shape carries no total field", async () => {
    const result = await stack.http.queryOk<{
      rows: Record<string, unknown>[];
      nextCursor: string | null;
      total?: number;
    }>(TenantQueries.list, {}, systemAdmin);
    expect(result.total).toBeUndefined();
  });

  test("total reflects the full match count, not capped by limit", async () => {
    await stack.http.writeOk(
      TenantHandlers.create,
      { key: "gamma", name: "Gamma LLC" },
      systemAdmin,
    );

    const unpaged = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      TenantQueries.list,
      {},
      systemAdmin,
    );
    const expectedTotal = unpaged.rows.length;
    expect(expectedTotal).toBeGreaterThanOrEqual(3);

    const paged = await stack.http.queryOk<{
      rows: Record<string, unknown>[];
      total?: number;
    }>(TenantQueries.list, { limit: 1, totalCount: true }, systemAdmin);
    expect(paged.rows.length).toBe(1);
    expect(paged.total).toBe(expectedTotal);
  });
});

// --- Scenario 6: Config integration ---

describe("scenario 6: config integration with tenant", () => {
  test("SystemAdmin sets smtpHost for tenant", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "tenant:config:smtp-host", value: "smtp.acme.com" },
      systemAdmin,
    );

    const configFn = createConfigAccessor(
      stack.registry,
      resolver,
      "00000000-0000-4000-8000-000000000001",
      systemAdmin.id,
      db,
    );
    expect(await configFn("tenant:config:smtp-host")).toBe("smtp.acme.com");
  });

  test("Admin cannot set smtpHost (only SystemAdmin)", async () => {
    const error = await stack.http.writeErr(
      ConfigHandlers.set,
      { key: "tenant:config:smtp-host", value: "smtp.hacked.com" },
      tenantAdmin,
    );
    expectErrorIncludes(error, "access_denied");
  });

  test("smtpPass is encrypted and accessible via ctx.config()", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "tenant:config:smtp-pass", value: "super-secret-pw" },
      systemAdmin,
    );

    const configFn = createConfigAccessor(
      stack.registry,
      resolver,
      "00000000-0000-4000-8000-000000000001",
      systemAdmin.id,
      db,
    );
    expect(await configFn("tenant:config:smtp-pass")).toBe("super-secret-pw");

    // Admin cannot see smtpPass in config.values (no read access)
    const values = await stack.http.queryOk<Record<string, unknown>>(
      ConfigQueries.values,
      {},
      tenantAdmin,
    );
    expect(values["tenant:config:smtp-pass"]).toBeUndefined();
  });

  test("maxUsers is system-only, returns default 50", async () => {
    const configFn = createConfigAccessor(
      stack.registry,
      resolver,
      "00000000-0000-4000-8000-000000000001",
      tenantAdmin.id,
      db,
    );
    expect(await configFn("tenant:config:max-users")).toBe(50);
  });

  test("maxUsers cannot be set by Admin (system-only)", async () => {
    const error = await stack.http.writeErr(
      ConfigHandlers.set,
      { key: "tenant:config:max-users", value: 100 },
      tenantAdmin,
    );
    expectErrorIncludes(error, "config_key_is_system_only");
  });

  test("maxUsers cannot be set by SystemAdmin either (system-only)", async () => {
    const error = await stack.http.writeErr(
      ConfigHandlers.set,
      { key: "tenant:config:max-users", value: 100 },
      systemAdmin,
    );
    expectErrorIncludes(error, "config_key_is_system_only");
  });

  test("companyName: Tenant-Admin sets, all read", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "tenant:config:company-name", value: "ACME GmbH" },
      tenantAdmin,
    );
    const configFn = createConfigAccessor(
      stack.registry,
      resolver,
      "00000000-0000-4000-8000-000000000001",
      tenantAdmin.id,
      db,
    );
    expect(await configFn("tenant:config:company-name")).toBe("ACME GmbH");
  });

  test("locale: select with valid option succeeds, invalid option rejected", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "tenant:config:locale", value: "fr" },
      tenantAdmin,
    );
    const configFn = createConfigAccessor(
      stack.registry,
      resolver,
      "00000000-0000-4000-8000-000000000001",
      tenantAdmin.id,
      db,
    );
    expect(await configFn("tenant:config:locale")).toBe("fr");

    const invalid = await stack.http.writeErr(
      ConfigHandlers.set,
      { key: "tenant:config:locale", value: "klingon" },
      tenantAdmin,
    );
    expectErrorIncludes(invalid, "invalid_option");
  });

  test("timezone: defaults to Europe/Berlin when unset", async () => {
    const configFn = createConfigAccessor(
      stack.registry,
      resolver,
      "00000000-0000-4000-8000-000000000001",
      tenantAdmin.id,
      db,
    );
    expect(await configFn("tenant:config:timezone")).toBe("Europe/Berlin");
  });

  test("priceModel: system-only, defaults to basic, Admin cannot override", async () => {
    const configFn = createConfigAccessor(
      stack.registry,
      resolver,
      "00000000-0000-4000-8000-000000000001",
      tenantAdmin.id,
      db,
    );
    expect(await configFn("tenant:config:price-model")).toBe("basic");

    const error = await stack.http.writeErr(
      ConfigHandlers.set,
      { key: "tenant:config:price-model", value: "pro" },
      tenantAdmin,
    );
    expectErrorIncludes(error, "config_key_is_system_only");
  });
});

// --- Scenario 7: Access denial ---

describe("scenario 7: access rules on handlers", () => {
  test("all handlers have correct access rules", async () => {
    // "system" for seed migrations and ops tooling; "SystemAdmin" for UI operators
    expect(rolesOf(stack.registry.getWriteHandler(TenantHandlers.create)?.access)).toEqual([
      "system",
      "SystemAdmin",
    ]);
    expect(rolesOf(stack.registry.getWriteHandler(TenantHandlers.update)?.access)).toEqual([
      ...access.admin,
    ]);
    expect(rolesOf(stack.registry.getWriteHandler(TenantHandlers.disable)?.access)).toEqual([
      "SystemAdmin",
    ]);
    // updateMemberRoles accepts "system" for seed migrations and ops tooling.
    // It also accepts access.admin ("TenantAdmin", "Admin", "SystemAdmin").
    expect(
      rolesOf(stack.registry.getWriteHandler(TenantHandlers.updateMemberRoles)?.access),
    ).toEqual(["system", ...access.admin]);
    expect(rolesOf(stack.registry.getQueryHandler(TenantQueries.list)?.access)).toEqual([
      "SystemAdmin",
    ]);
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
    const result = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      "tenant:query:tenant:list",
      {},
      systemAdmin,
    );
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
    const id = (created!["data"] as Record<string, unknown>)["id"] as string;

    // entityEdit loads the row via the detail QN, edits, then saves via update.
    const loaded = await stack.http.queryOk<Record<string, unknown>>(
      "tenant:query:tenant:detail",
      { id },
      systemAdmin,
    );
    expect(loaded["name"]).toBe("Delta");

    await stack.http.writeOk(
      "tenant:write:tenant:update",
      { id, version: loaded["version"], changes: { name: "Delta GmbH" } },
      systemAdmin,
    );

    const reloaded = await stack.http.queryOk<Record<string, unknown>>(
      "tenant:query:tenant:detail",
      { id },
      systemAdmin,
    );
    expect(reloaded["name"]).toBe("Delta GmbH");
  });

  test("the convention handlers are SystemAdmin-gated", () => {
    expect(rolesOf(stack.registry.getQueryHandler("tenant:query:tenant:list")?.access)).toEqual([
      "SystemAdmin",
    ]);
    expect(rolesOf(stack.registry.getQueryHandler("tenant:query:tenant:detail")?.access)).toEqual([
      "SystemAdmin",
    ]);
    expect(rolesOf(stack.registry.getWriteHandler("tenant:write:tenant:update")?.access)).toEqual([
      "SystemAdmin",
    ]);
  });
});

// Privilege-escalation guard: platform-global/reserved roles must never be
// writable into a tenant membership, not even by a SystemAdmin — once present
// they merge flat into the session and grant cross-tenant authority. The
// forbidden-role check runs before any DB access, so these reject without the
// memberships table being mounted in this stack.
describe("scenario 9: membership role escalation guard", () => {
  const FORBIDDEN_ROLES = ["SystemAdmin", "system", "all", "anonymous"];

  test("add-member rejects reserved/global roles even for SystemAdmin", async () => {
    for (const role of FORBIDDEN_ROLES) {
      const err = await stack.http.writeErr(
        TenantHandlers.addMember,
        { userId: systemAdmin.id, tenantId: systemAdmin.tenantId, roles: [role] },
        systemAdmin,
      );
      expectErrorIncludes(err, "access_denied");
    }
  });

  test("update-member-roles rejects reserved/global roles even for SystemAdmin", async () => {
    for (const role of FORBIDDEN_ROLES) {
      const err = await stack.http.writeErr(
        TenantHandlers.updateMemberRoles,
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
    await unsafeCreateEntityTable(db, userEntity);
    await unsafeCreateEntityTable(db, tenantInvitationEntity);

    for (const displayName of ["Zoe", "Anna"]) {
      const { id } = await seedUser(db, {
        email: `${displayName.toLowerCase()}@example.com`,
        displayName,
      });
      await seedTenantMembership(db, {
        userId: id,
        tenantId: teamAdmin.tenantId,
        roles: ["User"],
      });
      if (displayName === "Zoe") zoeId = id;
    }
    await seedRowViaEventStore(db, tenantInvitationsTable, {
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

  test("userId eq returns only that member, without pending invitations", async () => {
    expect((await queryTeam({})).total).toBe(3);

    const result = await queryTeam({ filters: [{ field: "userId", op: "eq", value: zoeId }] });

    expect(result.rows.map((row) => row.userId)).toEqual([zoeId]);
    expect(result.total).toBe(1);
  });

  test("an empty userId list matches nobody", async () => {
    const result = await queryTeam({ filters: [{ field: "userId", op: "in", value: [] }] });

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
    await queryTeam({ filters: [{ field: "userId", op: "eq", value: zoeId }] });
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

  test("sorts by displayName in both directions", async () => {
    const asc = await queryTeam({ sort: "displayName", sortDirection: "asc" });
    const desc = await queryTeam({ sort: "displayName", sortDirection: "desc" });

    expect(asc.rows.map((row) => row.displayName)).toEqual(["Anna", "Zoe", null]);
    expect(desc.rows.map((row) => row.displayName)).toEqual(["Zoe", "Anna", null]);
  });
});
