// What the five write verbs refuse besides version conflicts: entity- and field-level ownership,
// restore preconditions, rows that are already deleted, and the caller's `expect` precondition.

import { describe, expect, expectTypeOf, test } from "bun:test";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import type { WriteResult } from "@cosmicdrift/kumiko-types/handlers";
import { createEntity, createTextField } from "../../engine/index.ts";
import { from, fromParent } from "../../engine/ownership.ts";
import { createSystemUser } from "../../engine/system-user.ts";
import { createTestUser, TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import type { TenantDb } from "../tenant-db.ts";
import {
  dbStage,
  encryptedText,
  entityStore,
  inTransaction,
  loserCodes,
  plainText,
  refused,
  requiredText,
  tenantDbOf,
  written,
} from "./db-stage.ts";

const restrictedEntity = createEntity({
  name: "esWriteRestricted",
  fields: { email: requiredText },
  softDelete: true,
  access: { write: { Admin: "all" } },
});
const hardDeleteEntity = createEntity({ name: "esWriteHard", fields: { email: requiredText } });
const teamRowEntity = createEntity({
  name: "esWriteTeamRow",
  fields: { name: requiredText, teamId: plainText },
  softDelete: true,
});
const ownedFieldEntity = createEntity({
  name: "esWriteOwnedField",
  fields: {
    authorId: requiredText,
    note: createTextField({
      personal: false,
      reason: "test_fixture",
      access: { write: { Admin: "all", User: from("user:id", "authorId") } },
    }),
  },
});
const lifecycleEntity = createEntity({
  name: "esWriteExpect",
  fields: { status: plainText, note: plainText, secret: encryptedText },
});

const stage = dbStage({
  entities: [restrictedEntity, hardDeleteEntity, teamRowEntity, ownedFieldEntity, lifecycleEntity],
});
const restricted = entityStore(stage, restrictedEntity);
const hardDeleted = entityStore(stage, hardDeleteEntity);
const teamRows = entityStore(stage, teamRowEntity);
const owned = entityStore(stage, ownedFieldEntity);
const lifecycles = entityStore(stage, lifecycleEntity, { encryption: createTestEnvelopeCipher() });

const { admin, driver, user: nonAdmin } = TestUsers;

describe("entity-level ownership", () => {
  type Writer = ReturnType<typeof restricted.as>;
  const asNonAdmin = restricted.as(nonAdmin);
  const verbs: [string, (writer: Writer, id: string) => Promise<WriteResult<unknown>>][] = [
    ["create", (writer) => writer.create({ email: "created@test.de" })],
    ["update", (writer, id) => writer.update({ id, version: 1, changes: { email: "x@test.de" } })],
    ["delete", (writer, id) => writer.delete({ id })],
    ["forget", (writer, id) => writer.forget({ id })],
  ];

  test.each(verbs)("%s is refused without a write rule, an admin may", async (_verb, write) => {
    const id = await restricted.add({ email: "kept@test.de" });

    expect(await refused(write(asNonAdmin, id))).toMatchObject({
      details: { reason: "ownership_denied" },
    });

    expect(await restricted.rows()).toMatchObject([{ email: "kept@test.de", version: 1 }]);
    await written(write(restricted, id));
  });

  test("restore is refused without a write rule, an admin may", async () => {
    const id = await restricted.add({ email: "deleted@test.de" });
    await written(restricted.delete({ id }));

    expect(await refused(asNonAdmin.restore({ id }))).toMatchObject({
      details: { reason: "ownership_denied" },
    });

    expect(await restricted.rows()).toMatchObject([{ isDeleted: true }]);
    await written(restricted.restore({ id }));
  });

  // GDPR erasure runs as SYSTEM, which bypasses ownership.
  test.each([
    ["an admin", admin],
    ["the framework's system user", createSystemUser(admin.tenantId)],
  ])("forget by %s removes the row for good and records it", async (_label, user) => {
    const id = await restricted.add({ email: "gone@test.de" });

    await written(restricted.as(user).forget({ id }));

    expect(await restricted.rows()).toEqual([]);
    expect(await restricted.events({ type: "esWriteRestricted.forgotten" })).toMatchObject([
      { aggregateId: id },
    ]);
  });

  // The bypass is keyed on the id: a tenant-defined "system" role must not get an accidental
  // Art. 17 shortcut around access.write.
  test('a role merely named "system" may not forget', async () => {
    const id = await restricted.add({ email: "not-system@test.de" });
    const impostor = createTestUser({ id: 42, roles: ["system"] });

    expect(await refused(restricted.as(impostor).forget({ id }))).toMatchObject({
      details: { reason: "ownership_denied" },
    });
  });
});

describe("restore preconditions", () => {
  test("a row that is not deleted is not_deleted", async () => {
    const id = await restricted.add({ email: "alive@test.de" });
    expect(await refused(restricted.restore({ id }))).toMatchObject({
      details: { reason: "not_deleted" },
    });
  });

  test("an entity without softDelete gives soft_delete_not_enabled, bound db or not", async () => {
    const unboundDb = {} as TenantDb; // @cast-boundary test-fixture: not built by createTenantDb
    const id = await hardDeleted.add({ email: "hard@test.de" });
    const unknownId = "00000000-0000-4000-8000-000000000001";

    for (const restore of [
      hardDeleted.restore({ id }),
      hardDeleted.as(admin, unboundDb).restore({ id: unknownId }),
    ]) {
      expect(await refused(restore)).toMatchObject({
        details: { reason: "soft_delete_not_enabled" },
      });
    }
  });
});

// update(includeDeleted) moves a soft-deleted row without un-deleting it.
describe("update of a soft-deleted row", () => {
  async function deletedRowMove() {
    const id = await teamRows.add({ name: "moved", teamId: "team-a" });
    await written(teamRows.delete({ id }));
    return { id, version: 2, changes: { teamId: "team-b" } };
  }

  test("create, update and restore answer with the string id of the row", async () => {
    const created = await written(teamRows.create({ name: "typed", teamId: "team-a" }));
    const { id } = created;
    const updated = await written(
      teamRows.update({ id, version: 1, changes: { teamId: "team-b" } }),
    );
    await written(teamRows.delete({ id }));
    const restored = await written(teamRows.restore({ id }));

    expectTypeOf(created.id).toEqualTypeOf<string>();
    expectTypeOf(updated.id).toEqualTypeOf<string>();
    expectTypeOf(restored.id).toEqualTypeOf<string>();
    expect([updated.id, restored.id]).toEqual([id, id]);
    expect((await teamRows.list({})).rows).toMatchObject([{ id }]);
  });

  test("is not_found without the option", async () => {
    const move = await deletedRowMove();
    expect((await refused(teamRows.update(move))).code).toBe("not_found");
  });

  test("includeDeleted moves it, still deleted, and a restore lands in the new team", async () => {
    const move = await deletedRowMove();

    await written(teamRows.update(move, { includeDeleted: true }));

    expect((await teamRows.list({}, { includeDeleted: true })).rows).toMatchObject([
      { teamId: "team-b", isDeleted: true },
    ]);
    expect((await teamRows.list({})).rows).toEqual([]);
    await written(teamRows.restore({ id: move.id }));
    expect(await teamRows.detail({ id: move.id })).toMatchObject({ teamId: "team-b" });
  });

  test("includeDeleted does not cross the tenant boundary", async () => {
    const move = await deletedRowMove();
    const otherTenantDb = tenantDbOf(stage.db, { tenantId: testTenantId(99) });

    await refused(teamRows.as(admin, otherTenantDb).update(move, { includeDeleted: true }));

    expect(await teamRows.rows()).toMatchObject([{ teamId: "team-a" }]);
  });
});

// Without policies the rule has to keep tenants apart on its own.
describe("a rule inherited from the parent row, without row-level security", () => {
  const siteEntity = createEntity({
    name: "esWriteSite",
    fields: { name: requiredText },
    access: { write: { Admin: "all" } },
  });
  const roomEntity = createEntity({
    name: "esWriteRoom",
    fields: { siteId: requiredText },
    access: { write: { Admin: fromParent("siteId", "esWriteSite") } },
  });
  const superuserStage = dbStage({ applicationRole: false, entities: [siteEntity, roomEntity] });
  const sites = entityStore(superuserStage, siteEntity);
  const rooms = entityStore(superuserStage, roomEntity);
  const parentVisibility = { entities: new Map([["esWriteSite", siteEntity]]) };

  test("a parent of another tenant opens nothing", async () => {
    const own = await sites.add({ name: "own" });
    const foreign = await sites.add(
      { name: "foreign" },
      { ...admin, tenantId: TestUsers.otherTenant.tenantId },
    );

    expect(await refused(rooms.create({ siteId: foreign }, { parentVisibility }))).toMatchObject({
      details: { reason: "ownership_denied" },
    });
    await written(rooms.create({ siteId: own }, { parentVisibility }));
    expect(await rooms.rows()).toMatchObject([{ siteId: own }]);
  });
});

describe("field-level ownership", () => {
  const asUser = owned.as(nonAdmin);
  const deniedNote = { details: { reason: "ownership_denied", scope: "field", field: "note" } };
  const deriveNote = {
    preSave: async (changes: Record<string, unknown>) => ({ ...changes, note: "hook-derived" }),
  };

  test("a note may be created only by its author", async () => {
    const foreign = asUser.create({ authorId: driver.id, note: "not mine" });
    expect(await refused(foreign)).toMatchObject(deniedNote);

    await written(asUser.create({ authorId: nonAdmin.id, note: "mine" }));
  });

  test("a note may be changed only by its author", async () => {
    const foreignId = await owned.add({ authorId: driver.id, note: "original" });
    const ownId = await owned.add({ authorId: nonAdmin.id, note: "original" });
    const change = (id: string) => asUser.update({ id, version: 1, changes: { note: "changed" } });

    expect(await refused(change(foreignId))).toMatchObject(deniedNote);
    await written(change(ownId));

    expect(await owned.rows({ id: foreignId })).toMatchObject([{ note: "original" }]);
  });

  // Only what the user wrote is checked, not what a preSave hook derives.
  test("a note derived by preSave needs no right of the user", async () => {
    await written(asUser.create({ authorId: driver.id }, deriveNote));

    const id = await owned.add({ authorId: driver.id, note: "original" });
    await written(asUser.update({ id, version: 1, changes: {} }, deriveNote));
    expect(await owned.rows()).toMatchObject([{ note: "hook-derived" }, { note: "hook-derived" }]);
  });

  test("an update cannot move the row to another id", async () => {
    const id = await owned.add({ authorId: nonAdmin.id, note: "original" });
    const update = asUser.update({ id, version: 1, changes: { id: crypto.randomUUID() } });

    await expect(update).rejects.toThrow(/must not change the id/);
    expect(await owned.rows()).toMatchObject([{ id, version: 1 }]);
  });

  test("id and version returned by preSave do not reach the row", async () => {
    const { id } = await written(
      asUser.create(
        { authorId: nonAdmin.id, note: "mine" },
        { preSave: async (changes) => ({ ...changes, id: "hook-injected-id", version: 999 }) },
      ),
    );

    expect(id).not.toBe("hook-injected-id");
    expect(await owned.rows()).toMatchObject([{ id, version: 1 }]);
  });
});

// `expect` is the declarative "exactly once" guard on update(). It closes the gap for callers (like
// updateUserLifecycle) that opt out of the optimistic lock, so a late writer whose own version read
// is fresh never trips version_conflict.
describe("expect precondition", () => {
  type Values = Record<string, string | null>;
  const update = (id: string, changes: Values, expected: Values, db?: TenantDb) =>
    lifecycles
      .as(admin, db)
      .update({ id, changes }, { skipOptimisticLock: true, expect: expected });
  const toRequested = { status: "Requested" };
  const ifActive = { status: "Active" };

  test("a match applies once, a late second writer fails without a version race", async () => {
    const id = await lifecycles.add({ status: "Active" });

    await written(update(id, toRequested, ifActive));

    expect((await refused(update(id, { status: "Deleted" }, ifActive))).code).toBe(
      "precondition_failed",
    );
    expect(await lifecycles.rows()).toMatchObject([{ status: "Requested", version: 2 }]);
  });

  test.each([
    ["one of several fields differs", { status: "Active", note: "different" }],
    ["null is expected but the field is set", { note: null }],
  ])("fails and changes nothing when %s", async (_label, expected) => {
    const id = await lifecycles.add({ status: "Active", note: "kept" });

    expect((await refused(update(id, toRequested, expected))).code).toBe("precondition_failed");

    expect(await lifecycles.rows()).toMatchObject([{ status: "Active", note: "kept" }]);
  });

  test("null matches a field without a value", async () => {
    const id = await lifecycles.add({ status: "Active" });
    await written(update(id, { note: "now set" }, { note: null }));
    expect(await lifecycles.rows()).toMatchObject([{ note: "now set" }]);
  });

  test("an unknown or encrypted field is a developer error naming the field", async () => {
    const id = await lifecycles.add({ status: "Active" });

    await expect(update(id, toRequested, { nonexistent: "x" })).rejects.toThrow(/"nonexistent"/);
    await expect(update(id, toRequested, { secret: "x" })).rejects.toThrow(/"secret".*encrypted/);
  });

  // One transaction per racer, like the dispatcher in production. On the bare pool the winner's
  // event-append and projection-update commit separately, so the loser could see a torn state.
  test("of two concurrent writers with the same expectation exactly one applies", async () => {
    const id = await lifecycles.add({ status: "Active" });
    const race = () =>
      inTransaction(stage.db, admin, (tx) => update(id, toRequested, ifActive, tx));

    const [code] = loserCodes(await Promise.all([race(), race()]));

    expect(["precondition_failed", "version_conflict"]).toContain(String(code));
    // A read on the shared pool: the loser's failed statement must not have poisoned a connection.
    expect(await lifecycles.rows()).toMatchObject([{ status: "Requested", version: 2 }]);
  });
});
