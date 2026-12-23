// The tenant itself: create, read, rename, disable, its config keys and the edit screen's handlers.
// Update runs in system scope, so only its own check keeps an admin out of a foreign tenant.

import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { access, type SessionUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  emptyStackBeforeEachTest,
  expectErrorIncludes,
  outcomeOf,
  rolesOf,
  setupTestStackForSuite,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createConfigAccessor, createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { ConfigHandlers, ConfigQueries } from "../../config/web/constants.ts";
import { createTenantFeature } from "../feature.ts";
import { tenantInvitationEntity } from "../invitation-table.ts";
import { tenantMembershipEntity } from "../membership-table.ts";
import { tenantTable } from "../schema/tenant.ts";
import { TenantHandlers, TenantQueries } from "../web/constants.ts";
import { tenantStage } from "./tenant-suite.ts";

type Row = Record<string, unknown>;
type Page = { rows: Row[]; nextCursor: string | null; total?: number };

const { create, update, disable, enable } = TenantHandlers;
// The wire contract the tenant-list and tenant-edit screens compute: boot does not check that
// these handlers exist.
const screenList = "tenant:query:tenant:list";
const screenDetail = "tenant:query:tenant:detail";
const screenUpdate = "tenant:write:tenant:update";

const { admin, systemAdmin, otherTenant } = TestUsers;
const tenantAdmin = { ...admin, roles: ["TenantAdmin"] };
const acme = admin.tenantId;
const other = otherTenant.tenantId;
// Hex letters, so an uppercase spelling differs from the configured id.
const guarded: TenantId = "abcdef00-0000-4000-8000-000000000041";

const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
const resolver = createConfigResolver({ cipher: encryption });
const stack = setupTestStackForSuite(() => ({
  features: [createConfigFeature(), createTenantFeature({ protectedTenantIds: [guarded] })],
  extraContext: { configResolver: resolver, configEncryption: encryption },
}));
const stage = tenantStage(stack);
emptyStackBeforeEachTest(stack);

beforeEach(async () => {
  for (const tenant of [
    { id: acme, key: "acme", name: "ACME Corp" },
    { id: other, key: "other", name: "Other Inc" },
    { id: guarded, key: "guarded", name: "Platform" },
  ]) {
    await stack.http.writeOk(create, tenant, systemAdmin);
  }
});

const tenantRow = async (id: string) => (await stage.rowsOf(tenantTable, { id }))[0];
const keysOf = (page: Page) => page.rows.map((row) => row["key"]).sort();
const list = (payload: object = {}, handler: string = TenantQueries.list) =>
  stack.http.queryOk<Page>(handler, payload, systemAdmin);

describe("create and me", () => {
  test("a SystemAdmin creates a tenant", async () => {
    const answer = await stack.http.writeOk(create, { key: "beta", name: "Beta" }, systemAdmin);
    expect(answer).toMatchObject({
      data: { key: "beta", name: "Beta", isEnabled: true },
      isNew: true,
    });
  });

  test("an Admin cannot create one", async () => {
    const outcome = await stage.write(create, { key: "hacked", name: "Hacked" }, admin);
    expect(outcome).toBe("403 access_denied");
    expect(await stage.rowsOf(tenantTable, { key: "hacked" })).toEqual([]);
  });

  test("me returns the caller's tenant", async () => {
    const me = await stack.http.queryOk(TenantQueries.me, {}, systemAdmin);
    expect(me).toMatchObject({ key: "acme", name: "ACME Corp" });
  });

  test("me returns null when the tenant does not exist", async () => {
    const lost = { ...admin, tenantId: testTenantId(999) };
    expect(await stack.http.queryOk(TenantQueries.me, {}, lost)).toBeNull();
  });
});

describe("list", () => {
  test.each([TenantQueries.list, screenList])("%s returns all tenants", async (handler) => {
    expect(keysOf(await list({}, handler))).toEqual(["acme", "guarded", "other"]);
  });

  test("without totalCount the shape carries no total field", async () => {
    expect((await list()).total).toBeUndefined();
  });

  test("total is the full match count, not capped by limit", async () => {
    const paged = await list({ limit: 1, totalCount: true });
    expect(paged.rows).toHaveLength(1);
    expect(paged.total).toBe(3);
  });

  test("the team list declares the tenant-scoped entities it reads", () => {
    const declared = stack.registry.getQueryHandler(TenantQueries.teamList)?.liveEntities;
    expect(declared).toEqual([tenantMembershipEntity.name, tenantInvitationEntity.name]);
  });
});

describe("update, disable and enable", () => {
  const rename = (id: string, version = 1) => ({ id, changes: { name: "Renamed" }, version });

  test("update answers with the change", async () => {
    const answer = await stack.http.writeOk(update, rename(acme), admin);
    expect(answer).toMatchObject({ data: { name: "Renamed" }, isNew: false });
    expect(answer["changes"]).toEqual({ name: "Renamed" });
  });

  test.each<[string, string, SessionUser, TenantId]>([
    ["an Admin renames their own tenant", update, admin, acme],
    ["a TenantAdmin renames their own tenant", update, tenantAdmin, acme],
    ["a SystemAdmin renames any tenant", update, systemAdmin, other],
    ["the edit screen renames an unprotected tenant", screenUpdate, systemAdmin, other],
  ])("%s", async (_name, handler, caller, id) => {
    expect(await stage.write(handler, rename(id), caller)).toBe("200");
    expect(await tenantRow(id)).toMatchObject({ name: "Renamed" });
  });

  test("a SystemAdmin disables, enables and then renames a tenant", async () => {
    const off = await stack.http.writeOk(disable, { id: other }, systemAdmin);
    expect(off).toMatchObject({ data: { isEnabled: false } });
    expect(await tenantRow(other)).toMatchObject({ isEnabled: false });
    const on = await stack.http.writeOk(enable, { id: other }, systemAdmin);
    expect(on).toMatchObject({ data: { isEnabled: true } });
    expect(await tenantRow(other)).toMatchObject({ isEnabled: true });
    expect(await stage.write(update, rename(other, 3), systemAdmin)).toBe("200");
    expect(await tenantRow(other)).toMatchObject({ name: "Renamed" });
  });

  const switchedOff = { id: guarded, changes: { name: "Renamed", isEnabled: false }, version: 1 };
  test.each<[string, string, SessionUser, { id: string }, string]>([
    ["an Admin on a foreign tenant", update, admin, rename(other), "404 tenant_not_found"],
    [
      "a TenantAdmin on a foreign tenant",
      update,
      tenantAdmin,
      rename(other),
      "404 tenant_not_found",
    ],
    [
      "a TenantAdmin on a protected tenant",
      update,
      tenantAdmin,
      rename(guarded),
      "404 tenant_not_found",
    ],
    ["update of a protected tenant", update, systemAdmin, rename(guarded), "422 tenant_protected"],
    [
      "screen update of a protected tenant",
      screenUpdate,
      systemAdmin,
      switchedOff,
      "422 tenant_protected",
    ],
    [
      "disable of a protected tenant",
      disable,
      systemAdmin,
      { id: guarded },
      "422 tenant_protected",
    ],
    [
      "disable of a protected tenant, id in uppercase",
      disable,
      systemAdmin,
      { id: guarded.toUpperCase() },
      "422 tenant_protected",
    ],
  ])("refused without a trace: %s", async (_name, handler, caller, payload, refusal) => {
    const id = payload.id.toLowerCase();
    const stored = async () => [
      await tenantRow(id),
      await storedEvents(stack.db, { aggregateId: id }),
    ];
    const before = await stored();
    expect(await stage.write(handler, payload, caller)).toBe(refusal);
    expect(await stored()).toEqual(before);
  });

  test("enable on a protected tenant stays allowed", async () => {
    expect(await stage.write(enable, { id: guarded }, systemAdmin)).toBe("200");
    expect(await tenantRow(guarded)).toMatchObject({ isEnabled: true });
  });

  test("the edit screen loads the row and its save persists", async () => {
    const load = () => stack.http.queryOk<Row>(screenDetail, { id: other }, systemAdmin);
    const loaded = await load();
    expect(loaded["name"]).toBe("Other Inc");
    const payload = { id: other, version: loaded["version"], changes: { name: "Other GmbH" } };
    expect(await stage.write(screenUpdate, payload, systemAdmin)).toBe("200");
    expect((await load())["name"]).toBe("Other GmbH");
  });
});

describe("config keys", () => {
  const key = (name: string) => `tenant:config:${name}`;
  const set = async (name: string, value: unknown, user: SessionUser) =>
    outcomeOf(await stack.http.write(ConfigHandlers.set, { key: key(name), value }, user));
  const configValue = (name: string, user: SessionUser) =>
    createConfigAccessor(stack.registry, resolver, acme, user.id, stack.db)(key(name));

  test.each<[string, string, SessionUser]>([
    ["smtp-host", "smtp.acme.com", systemAdmin],
    ["company-name", "ACME GmbH", admin],
    ["locale", "fr", admin],
  ])("%s is set to %s", async (name, value, user) => {
    expect(await set(name, value, user)).toBe("200");
    expect(await configValue(name, user)).toBe(value);
  });

  test.each<[string, unknown, SessionUser, string]>([
    ["smtp-host", "smtp.hacked.com", admin, "403 access_denied"],
    ["max-users", 100, admin, "403 config_key_is_system_only"],
    ["max-users", 100, systemAdmin, "403 config_key_is_system_only"],
    ["price-model", "pro", admin, "403 config_key_is_system_only"],
  ])("%s cannot be set to %s", async (name, value, user, refusal) => {
    expect(await set(name, value, user)).toBe(refusal);
  });

  test("locale rejects a value outside its options", async () => {
    const payload = { key: key("locale"), value: "klingon" };
    const err = await stack.http.writeErr(ConfigHandlers.set, payload, admin);
    expectErrorIncludes(err, "invalid_option");
  });

  test.each([
    ["max-users", 50],
    ["timezone", "Europe/Berlin"],
    ["price-model", "basic"],
  ])("%s defaults to %s", async (name, value) => {
    expect(await configValue(name, admin)).toBe(value);
  });

  test("smtp-pass is readable through ctx.config() and hidden from an Admin", async () => {
    expect(await set("smtp-pass", "super-secret-pw", systemAdmin)).toBe("200");
    expect(await configValue("smtp-pass", systemAdmin)).toBe("super-secret-pw");
    const values = await stack.http.queryOk<Row>(ConfigQueries.values, {}, admin);
    expect(values[key("smtp-pass")]).toBeUndefined();
  });
});

describe("access rules", () => {
  // "system" is for seed migrations and ops tooling.
  test.each<[string, readonly string[]]>([
    [create, ["system", "SystemAdmin"]],
    [update, access.admin],
    [disable, ["SystemAdmin"]],
    [enable, ["SystemAdmin"]],
    [TenantHandlers.updateMemberRoles, ["system", ...access.admin]],
    [TenantQueries.list, ["SystemAdmin"]],
    [screenList, ["SystemAdmin"]],
    [screenDetail, ["SystemAdmin"]],
    [screenUpdate, ["SystemAdmin"]],
  ])("%s is open to %j", (handler, roles) => {
    const { registry } = stack;
    const found = registry.getWriteHandler(handler) ?? registry.getQueryHandler(handler);
    expect(rolesOf(found?.access)).toEqual([...roles]);
  });

  test("me is open to all, scoped to the caller's own tenant", () => {
    expect(stack.registry.getQueryHandler(TenantQueries.me)?.access).toEqual({
      openToAll: {
        reason:
          "any signed-in user reads only their own active tenant; the query is scoped " +
          "to the caller's own tenantId",
      },
    });
  });

  // Once in a membership, a platform role merges flat into the session: cross-tenant authority.
  test.each([TenantHandlers.addMember, TenantHandlers.updateMemberRoles])(
    "%s rejects reserved roles even for a SystemAdmin",
    async (handler) => {
      for (const role of ["SystemAdmin", "system", "all", "anonymous"]) {
        const payload = { userId: systemAdmin.id, tenantId: acme, roles: [role] };
        const err = await stack.http.writeErr(handler, payload, systemAdmin);
        expect(err.code).toBe("access_denied");
      }
    },
  );
});
