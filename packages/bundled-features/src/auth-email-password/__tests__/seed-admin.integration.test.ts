// seedAdmin and seedAdminGuarded: tenants, one account and its memberships, repeatable at every
// boot. The guarded variant also finds an account whose blind index is missing.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  asRawClient,
  createEventStoreExecutor,
  fetchOne,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  emptyStackBeforeEachTest,
  resetBlindIndexKeyForTests,
  storedEvents,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { verifyPassword } from "../../shared/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { seedAdmin, seedAdminGuarded, seedUserWithPassword } from "../seeding.ts";
import { authStackForSuite } from "./auth-stage.ts";

const EMAIL = "sysadmin@example.com";
const PASSWORD = "sysadmin-pw-114";
const FIRST: TenantId = crypto.randomUUID();
const SECOND: TenantId = crypto.randomUUID();

const membership = (tenantId: TenantId, role: string) => ({
  tenantId,
  tenantKey: `tenant-${tenantId}`,
  tenantName: "Demo",
  roles: [role],
});
const withoutPassword = {
  email: EMAIL,
  displayName: "Sysadmin",
  globalRoles: ["SystemAdmin"],
  memberships: [membership(FIRST, "TenantAdmin")],
};
const admin = { ...withoutPassword, password: PASSWORD };

const { stack } = authStackForSuite();
emptyStackBeforeEachTest(stack);

const userRow = async (id: string) => fetchOne(stack.db, userTable, { id });
const userIds = async () => (await selectMany(stack.db, userTable)).map((row) => row["id"]);
const memberIds = async () =>
  (await selectMany(stack.db, tenantMembershipsTable)).map((row) => row["userId"]);
const isPasswordOf = async (id: string, password: string) =>
  verifyPassword(String((await userRow(id))?.["passwordHash"]), password);

describe("seedAdmin", () => {
  test("creates the tenants, the user with a hashed password and the memberships", async () => {
    const memberships = [membership(FIRST, "Admin"), membership(SECOND, "User")];
    const { id } = await seedAdmin(stack.db, { ...admin, memberships });

    const tenants = await selectMany(stack.db, tenantTable);
    expect(tenants.map((tenant) => tenant["id"]).sort()).toEqual([FIRST, SECOND].sort());
    expect(await selectMany(stack.db, userTable, { email: EMAIL })).toMatchObject([{ id }]);
    expect((await userRow(id))?.["passwordHash"]).toMatch(/^\$argon2/);
    expect(await isPasswordOf(id, PASSWORD)).toBe(true);
    expect(await isPasswordOf(id, "wrong-pw")).toBe(false);
    const rolesIn = async (tenantId: TenantId) =>
      (await fetchOne(stack.db, tenantMembershipsTable, { userId: id, tenantId }))?.["roles"];
    expect(await rolesIn(FIRST)).toBe('["Admin"]');
    expect(await rolesIn(SECOND)).toBe('["User"]');
  });

  test.each([
    ["the locale", { ...admin, locale: "de" }, { locale: "de" }],
    ["the locale without a password", { ...withoutPassword, locale: "fr" }, { locale: "fr" }],
    ["a verified address", { ...admin, emailVerified: true }, { emailVerified: true }],
    ["an unverified address by default", admin, { emailVerified: false }],
    ["no hash without a password", withoutPassword, { passwordHash: null }],
  ])("stores %s", async (_title, options, stored) => {
    const { id } = await seedAdmin(stack.db, options);
    expect(await userRow(id)).toMatchObject(stored);
  });

  test.each([
    ["another password", { ...admin, password: "another-pw" }],
    ["no password", withoutPassword],
  ])("run again with %s changes nothing", async (_title, again) => {
    const { id } = await seedAdmin(stack.db, admin);

    expect((await seedAdmin(stack.db, again)).id).toBe(id);

    expect(await userIds()).toEqual([id]);
    expect(await isPasswordOf(id, PASSWORD)).toBe(true);
    expect(await isPasswordOf(id, "another-pw")).toBe(false);
    expect(await memberIds()).toEqual([id]);
    const created = (await storedEvents(stack.db, {}))
      .map(({ type }) => type)
      .filter((type) => type.endsWith(".created"));
    expect(created.sort()).toEqual(["tenant-membership.created", "tenant.created", "user.created"]);
  });
});

/** Emails are stored encrypted, so only the blind index can find an account by its email. */
function encryptedEmails() {
  subjectKeysForEachTest();
  beforeEach(() => configureBlindIndexKey(Buffer.alloc(32, 14).toString("base64")));
  afterEach(resetBlindIndexKeyForTests);
}

describe.each([
  ["encrypted", encryptedEmails],
  ["plain", () => {}],
])("seedAdminGuarded with %s emails", (_mode, setUp) => {
  setUp();

  test("run again creates no second account", async () => {
    const { id } = await seedAdminGuarded(stack.db, admin);
    expect((await seedAdminGuarded(stack.db, admin)).id).toBe(id);
    expect(await userIds()).toEqual([id]);
    expect(await memberIds()).toEqual([id]);
  });

  test("gives a stranger who registered with the email neither membership nor proof", async () => {
    const password = "attacker-chosen-password";
    const stranger = { email: EMAIL, password, displayName: "Squatter" };
    const { id } = await seedUserWithPassword(stack.db, stranger);

    expect((await seedAdminGuarded(stack.db, { ...admin, emailVerified: true })).id).toBe(id);

    expect(await memberIds()).toEqual([]);
    expect(await userRow(id)).toMatchObject({ emailVerified: false });
  });

  test("verifies an earlier seed account that has the same password", async () => {
    const { id } = await seedAdmin(stack.db, admin);
    expect(await userRow(id)).toMatchObject({ emailVerified: false });

    expect((await seedAdminGuarded(stack.db, { ...admin, emailVerified: true })).id).toBe(id);

    expect(await userRow(id)).toMatchObject({ emailVerified: true });
    expect(await memberIds()).toEqual([id]);
  });
});

describe("an account with encrypted email", () => {
  encryptedEmails();

  /** As for rows from before there was a blind index key, or after the subject key was erased. */
  const blankBlindIndex = () =>
    asRawClient(stack.db).unsafe(`UPDATE "${userTable.tableName}" SET email_bidx = NULL`);
  const idByEmail = async () => (await fetchOne(stack.db, userTable, { email: EMAIL }))?.["id"];

  test.each([
    ["is found and gets its index back", {}, false],
    ["is also verified when the seed says so", { emailVerified: true }, true],
  ])("without a blind index %s", async (_title, options, emailVerified) => {
    const { id } = await seedAdminGuarded(stack.db, admin);
    await blankBlindIndex();
    expect(await idByEmail()).toBeUndefined();

    expect((await seedAdminGuarded(stack.db, { ...admin, ...options })).id).toBe(id);

    expect(await idByEmail()).toBe(id);
    expect(await userRow(id)).toMatchObject({ emailVerified });
    expect(await userIds()).toEqual([id]);
    expect(await memberIds()).toEqual([id]);
  });

  // seedUser looks at the blind index only, and no unique index can catch the second row: one is
  // on random ciphertext, the other skips empty blind indexes. If this ever fails, seedAdmin finds
  // the account itself and the guard can be revisited.
  test("without a blind index is duplicated by the unguarded seedAdmin", async () => {
    const { id } = await seedAdmin(stack.db, admin);
    await blankBlindIndex();
    expect((await seedAdmin(stack.db, admin)).id).not.toBe(id);
    expect(await userIds()).toHaveLength(2);
  });

  test("that exists twice already is reused in its oldest row", async () => {
    const oldest = await seedAdmin(stack.db, admin);
    await blankBlindIndex();
    const duplicate = await seedAdmin(stack.db, admin);
    // The order must come from the dates, not from ids that happen to sort the same way.
    const insertedAt = async (id: string) => {
      const row = await fetchOne<{ insertedAt: { epochNanoseconds: bigint } }>(
        stack.db,
        userTable,
        { id },
      );
      return row?.insertedAt.epochNanoseconds;
    };
    const newer = await insertedAt(duplicate.id);
    expect(typeof newer).toBe("bigint");
    expect(await insertedAt(oldest.id)).toBeLessThan(newer ?? 0n);

    expect((await seedAdminGuarded(stack.db, admin)).id).toBe(oldest.id);
    expect((await userIds()).sort()).toEqual([oldest.id, duplicate.id].sort());
  });

  /** As written before emails were lowercased; seedUser no longer does that. */
  async function storedAsTyped(email: string): Promise<string> {
    const by = createSystemUser(SYSTEM_TENANT_ID);
    const tenantDb = createTenantDb({
      db: stack.db,
      tenantId: by.tenantId,
      mode: "system",
      reason: "User is tenant-agnostic, the legacy row is written through a system-mode handle",
    });
    const executor = createEventStoreExecutor(userTable, userEntity, { entityName: "user" });
    const result = await executor.create({ email, displayName: "Legacy" }, by, tenantDb);
    if (!result.isSuccess) throw new Error(`legacy user insert failed: ${result.error.code}`);
    return String(result.data["id"]);
  }

  test("stored with upper case is reused and repaired", async () => {
    const id = await storedAsTyped("SysAdmin@Example.com");
    expect(await idByEmail()).toBeUndefined();
    expect((await seedAdminGuarded(stack.db, admin)).id).toBe(id);
    expect(await userIds()).toEqual([id]);
    expect(await idByEmail()).toBe(id);
  });

  test("is reused when the seed writes the email in upper case", async () => {
    const { id } = await seedAdminGuarded(stack.db, admin);
    const again = await seedAdminGuarded(stack.db, { ...admin, email: EMAIL.toUpperCase() });
    expect(again.id).toBe(id);
    expect(await userIds()).toEqual([id]);
  });

  test("of somebody else stays as it is", async () => {
    const other = await seedUser(stack.db, { email: "dealer@example.com", displayName: "Dealer" });
    const { id } = await seedAdminGuarded(stack.db, admin);
    await blankBlindIndex();
    await seedAdminGuarded(stack.db, admin);
    expect((await userIds()).sort()).toEqual([other.id, id].sort());
  });

  test("of somebody else that cannot be decrypted does not stop the seed", async () => {
    await seedUser(stack.db, { email: "foreign@example.com", displayName: "Foreign" });
    // A new key store: the subject key of the foreign row is gone.
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    const { id } = await seedAdminGuarded(stack.db, admin);
    expect(await userIds()).toContain(id);
  });

  test("is not seeded blindly when the blind index key is missing", async () => {
    await seedAdminGuarded(stack.db, admin);
    resetBlindIndexKeyForTests();
    await expect(seedAdminGuarded(stack.db, admin)).rejects.toThrow(/blind-index key/);
    expect(await userIds()).toHaveLength(1);
  });

  test("gets no further event from repeated seeds", async () => {
    await seedAdminGuarded(stack.db, admin);
    const { length } = await selectMany(stack.db, eventsTable);
    await seedAdminGuarded(stack.db, admin);
    await seedAdminGuarded(stack.db, admin);
    expect(await selectMany(stack.db, eventsTable)).toHaveLength(length);
  });
});
