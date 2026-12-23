// The five write-verbs (create/update/delete/forget/restore) have several
// error paths the existing suites (event-store-executor.integration.test.ts,
// unique-violation-mapping.integration.test.ts) don't touch: entity- and
// field-level ownership denials, explicit version conflicts, the forget()
// verb entirely, and restore()'s two precondition failures.

import { afterAll, beforeAll, beforeEach, describe, expect, expectTypeOf, test } from "bun:test";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import { asRawClient, transaction } from "../../db/query.ts";
import { createEntity, createTextField } from "../../engine/index.ts";
import { from } from "../../engine/ownership.ts";
import { createSystemUser } from "../../engine/system-user.ts";
import { append } from "../../event-store/index.ts";
import { createTestUser, TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import {
  configureEntityFieldEncryption,
  resetEntityFieldEncryptionCacheForTests,
} from "../entity-field-encryption.ts";
import { createEventStoreExecutor } from "../event-store-executor.ts";
import { buildEventMetadata } from "../event-store-executor-context.ts";
import { withEsMaintenance } from "../queries/es-maintenance.ts";
import { buildEntityTable } from "../table-builder.ts";
import { createTenantDb, type TenantDb } from "../tenant-db.ts";

let testDb: TestDb;
let tdb: TenantDb;
const admin = TestUsers.admin;
const nonAdmin = TestUsers.user;
const CIPHER_KEY = Buffer.from("a]bJm#kP9xQ2@wN!vL$hR5yT8eU0iO3f").toString("base64");

beforeAll(async () => {
  testDb = await createTestDb();
  tdb = createTenantDb({ db: testDb.db, tenantId: admin.tenantId });
});

afterAll(async () => {
  await testDb.cleanup();
});

const requiredText = () =>
  createTextField({ required: true, personal: false, reason: "test_fixture" });
const plainText = () => createTextField({ personal: false, reason: "test_fixture" });
const encryptedText = () =>
  createTextField({ personal: false, reason: "test_fixture", encrypted: true });

// Builds the executor and registers table creation plus a per-test truncate for it.
function executorFor<E extends EntityDefinition & { name: string }>(entity: E) {
  const crud = createEventStoreExecutor(buildEntityTable(entity), entity, {
    entityName: entity.name,
  });
  beforeAll(async () => {
    await unsafeCreateEntityTable(testDb.db, entity, entity.name);
  });
  beforeEach(async () => {
    await withEsMaintenance(testDb.db, (tx) =>
      asRawClient(tx).unsafe(`TRUNCATE kumiko_events, ${entity.table} RESTART IDENTITY CASCADE`),
    );
  });
  return crud;
}

type Outcome =
  { isSuccess: true } | { isSuccess: false; error: { code: string; details?: unknown } };

function unwrap<T>(result: { isSuccess: true; data: T } | { isSuccess: false }): T {
  if (!result.isSuccess) throw new Error(`write failed: ${Bun.inspect(result)}`);
  return result.data;
}

function errorOf(result: Outcome) {
  if (result.isSuccess) throw new Error("expected the write to fail, but it succeeded");
  return result.error;
}

const detailsOf = (result: Outcome) =>
  errorOf(result).details as { reason?: string; scope?: string; field?: string };

async function query<TRow>(sql: string, params: unknown[] = []): Promise<TRow[]> {
  return (await asRawClient(testDb.db).unsafe(sql, params)) as TRow[];
}

// Guards against Bun.SQL's pooled-connection poisoning: a losing write provokes a real 23505 on
// the shared pool, which would otherwise surface in a later, unrelated test.
async function expectPoolHealthy() {
  const rows = await query<{ ok: number }>(`SELECT 1 AS ok`);
  expect(rows[0]?.ok).toBe(1);
}

const inTransaction = <T>(write: (db: TenantDb) => Promise<T>) =>
  transaction(testDb.db, (tx) => write(createTenantDb({ db: tx, tenantId: admin.tenantId })));

// Exactly one write must win; returns the error codes of the others.
function loserCodes(results: Outcome[]) {
  expect(results.filter((r) => r.isSuccess)).toHaveLength(1);
  return results.filter((r) => !r.isSuccess).map((r) => errorOf(r).code);
}

const restrictedEntity = createEntity({
  name: "esWriteRestricted",
  table: "read_es_write_restricted",
  fields: { email: requiredText() },
  softDelete: true,
  access: { write: { Admin: "all" } },
});

describe("event-store-executor write-verbs — entity-level ownership_denied", () => {
  const crud = executorFor(restrictedEntity);
  const createAsAdmin = async (email: string) =>
    unwrap(await crud.create({ email }, admin, tdb)).id;

  test("create: role without a write-rule → ownership_denied", async () => {
    const result = await crud.create({ email: "denied@test.de" }, nonAdmin, tdb);
    expect(detailsOf(result).reason).toBe("ownership_denied");
  });

  const deniedVerbs: Array<[string, (id: string) => Promise<Outcome>]> = [
    [
      "update",
      (id) => crud.update({ id, version: 1, changes: { email: "changed@test.de" } }, nonAdmin, tdb),
    ],
    ["delete", (id) => crud.delete({ id }, nonAdmin, tdb)],
    ["forget", (id) => crud.forget({ id }, nonAdmin, tdb)],
    [
      "restore",
      async (id) => {
        unwrap(await crud.delete({ id }, admin, tdb));
        return crud.restore({ id }, nonAdmin, tdb);
      },
    ],
  ];

  test.each(deniedVerbs)("%s: role without a write-rule → ownership_denied", async (verb, act) => {
    const id = await createAsAdmin(`to-${verb}@test.de`);
    expect(detailsOf(await act(id)).reason).toBe("ownership_denied");
  });

  // GDPR erasure runs as SYSTEM, which bypasses ownership.
  test.each([
    ["admin (happy path)", admin],
    ["framework system user (GDPR erasure)", createSystemUser(admin.tenantId)],
  ])("forget by %s hard-deletes the row and appends a forgotten event", async (_label, user) => {
    const id = await createAsAdmin("gone@test.de");

    unwrap(await crud.forget({ id }, user, tdb));

    const rows = await query(
      `SELECT id FROM read_es_write_restricted WHERE email = 'gone@test.de'`,
    );
    expect(rows).toHaveLength(0);
    const events = await query(
      `SELECT type FROM kumiko_events WHERE type = 'esWriteRestricted.forgotten' AND aggregate_id = $1`,
      [String(id)],
    );
    expect(events).toHaveLength(1);
  });

  test('forget: a role named "system" that isn\'t the framework SYSTEM_USER_ID is still denied', async () => {
    // The bypass is keyed on the id: a tenant-defined "system" role must not get an accidental
    // Art.17 shortcut around access.write.
    const id = await createAsAdmin("not-system@test.de");
    const impostor = createTestUser({ id: 42, roles: ["system"] });

    const result = await crud.forget({ id }, impostor, tdb);

    expect(detailsOf(result).reason).toBe("ownership_denied");
  });

  test("restore: not yet deleted row → not_deleted", async () => {
    const id = await createAsAdmin("notdeleted@test.de");
    expect(detailsOf(await crud.restore({ id }, admin, tdb)).reason).toBe("not_deleted");
  });
});

const hardDeleteEntity = createEntity({
  name: "esWriteHard",
  table: "read_es_write_hard",
  fields: { email: requiredText() },
});

describe("event-store-executor write-verbs — restore without softDelete", () => {
  const crud = executorFor(hardDeleteEntity);

  test("restore on an entity without softDelete → soft_delete_not_enabled", async () => {
    const { id } = unwrap(await crud.create({ email: "hard@test.de" }, admin, tdb));

    const result = await crud.restore({ id }, admin, tdb);

    expect(detailsOf(result).reason).toBe("soft_delete_not_enabled");
  });

  test("restore validation errors win over a missing runner binding", async () => {
    const unboundDb = {} as TenantDb; // @cast-boundary test-fixture: not built by createTenantDb
    const result = await crud.restore(
      { id: "00000000-0000-4000-8000-000000000001" },
      admin,
      unboundDb,
    );
    expect(detailsOf(result).reason).toBe("soft_delete_not_enabled");
  });
});

const teamRowEntity = createEntity({
  name: "esWriteTeamRow",
  table: "read_es_write_team_row",
  fields: { name: requiredText(), teamId: plainText() },
  softDelete: true,
});

// update(includeDeleted) moves a soft-deleted row without un-deleting it.
describe("event-store-executor write-verbs — update on soft-deleted rows", () => {
  const crud = executorFor(teamRowEntity);
  const createRow = async (name: string) =>
    unwrap(await crud.create({ name, teamId: "team-a" }, admin, tdb));

  async function createDeletedRow() {
    const { id } = await createRow("moved");
    unwrap(await crud.delete({ id }, admin, tdb));
    return { id, version: 2 };
  }

  const toTeamB = { teamId: "team-b" };

  test("create, update and restore return the string aggregate id", async () => {
    const created = await createRow("typed");
    expectTypeOf(created.id).toEqualTypeOf<string>();
    expect((await crud.list({}, admin, tdb)).rows[0]?.id).toBe(created.id);

    const updated = unwrap(
      await crud.update({ id: created.id, version: 1, changes: toTeamB }, admin, tdb),
    );
    expectTypeOf(updated.id).toEqualTypeOf<string>();
    expect(updated.id).toBe(created.id);

    await crud.delete({ id: created.id }, admin, tdb);
    const restored = unwrap(await crud.restore({ id: created.id }, admin, tdb));
    expectTypeOf(restored.id).toEqualTypeOf<string>();
    expect(restored.id).toBe(created.id);
  });

  test("without the option a soft-deleted row is not found", async () => {
    const row = await createDeletedRow();
    const result = await crud.update({ ...row, changes: toTeamB }, admin, tdb);
    expect(errorOf(result).code).toBe("not_found");
  });

  test("includeDeleted moves the row, keeps it deleted, and the later restore lands in the new team", async () => {
    const row = await createDeletedRow();
    unwrap(await crud.update({ ...row, changes: toTeamB }, admin, tdb, { includeDeleted: true }));

    const stillDeleted = await crud.list({}, admin, tdb, { includeDeleted: true });
    expect(stillDeleted.rows).toHaveLength(1);
    expect(stillDeleted.rows[0]).toMatchObject({ teamId: "team-b", isDeleted: true });
    expect((await crud.list({}, admin, tdb)).rows).toHaveLength(0);

    unwrap(await crud.restore({ id: row.id }, admin, tdb));
    expect(await crud.detail({ id: row.id }, admin, tdb)).toMatchObject({ teamId: "team-b" });
  });

  test("includeDeleted does not cross the tenant boundary", async () => {
    const row = await createDeletedRow();
    const otherTenantDb = createTenantDb({ db: testDb.db, tenantId: testTenantId(99) });

    const result = await crud.update({ ...row, changes: toTeamB }, admin, otherTenantDb, {
      includeDeleted: true,
    });

    expect(result.isSuccess).toBe(false);
  });
});

const ownedFieldEntity = createEntity({
  name: "esWriteOwnedField",
  table: "read_es_write_owned_field",
  fields: {
    authorId: requiredText(),
    note: createTextField({
      personal: false,
      reason: "test_fixture",
      access: { write: { Admin: "all", User: from("user:id", "authorId") } },
    }),
  },
});

// checkWriteFieldOwnership via a row-scoped rule.
describe("event-store-executor write-verbs — field-level ownership_denied", () => {
  const crud = executorFor(ownedFieldEntity);
  const createForDriver = async () =>
    unwrap(await crud.create({ authorId: TestUsers.driver.id, note: "original" }, admin, tdb)).id;
  const hookNote = {
    preSave: async (changes: Record<string, unknown>) => ({ ...changes, note: "hook-derived" }),
  };

  test("create: writing `note` while authorId names someone else → ownership_denied (field scope)", async () => {
    const result = await crud.create(
      { authorId: TestUsers.driver.id, note: "not mine" },
      nonAdmin,
      tdb,
    );
    const details = detailsOf(result);
    expect(details.reason).toBe("ownership_denied");
    expect(details.scope).toBe("field");
    expect(details.field).toBe("note");
  });

  test("create: writing `note` as the named author succeeds", async () => {
    const result = await crud.create({ authorId: nonAdmin.id, note: "mine" }, nonAdmin, tdb);
    expect(result.isSuccess).toBe(true);
  });

  test("update: changing `note` on someone else's row → ownership_denied (field scope)", async () => {
    const id = await createForDriver();

    const result = await crud.update(
      { id, version: 1, changes: { note: "hijacked" } },
      nonAdmin,
      tdb,
    );

    expect(detailsOf(result).reason).toBe("ownership_denied");
  });

  // Only what the user wrote in `payload.changes` is ownership-checked, not what a preSave hook
  // derives.
  test("create: preSave-derived `note` (not submitted by the user) does not trigger ownership_denied", async () => {
    const result = await crud.create({ authorId: TestUsers.driver.id }, nonAdmin, tdb, hookNote);
    expect(result.isSuccess).toBe(true);
  });

  test("update: preSave-derived `note` (not submitted by the user) does not trigger ownership_denied", async () => {
    const id = await createForDriver();
    const result = await crud.update({ id, version: 1, changes: {} }, nonAdmin, tdb, hookNote);
    expect(result.isSuccess).toBe(true);
  });

  // `id`/`version` echoed back by a preSave hook must not leak into the persisted row.
  test("create: preSave hook returning `id`/`version` does not override the minted aggregateId", async () => {
    const created = unwrap(
      await crud.create({ authorId: nonAdmin.id, note: "mine" }, nonAdmin, tdb, {
        preSave: async (changes) => ({ ...changes, id: "hook-injected-id", version: 999 }),
      }),
    );
    expect(created.id).not.toBe("hook-injected-id");

    const rows = await query(`SELECT id FROM read_es_write_owned_field WHERE id = $1`, [
      created.id,
    ]);
    expect(rows.length).toBe(1);
  });
});

const versionEntity = createEntity({
  name: "esWriteVersion",
  table: "read_es_write_version",
  fields: { email: requiredText() },
});

describe("event-store-executor write-verbs — version_conflict edge cases", () => {
  const crud = executorFor(versionEntity);

  test("create with an explicit id that already has a stream → version_conflict", async () => {
    const { id } = unwrap(await crud.create({ email: "first@test.de" }, admin, tdb));

    const collision = await crud.create({ id, email: "second@test.de" }, admin, tdb);

    expect(errorOf(collision).code).toBe("version_conflict");
    // The native outbox reads these details to tell a lost answer from a real conflict.
    expect(errorOf(collision).details).toMatchObject({ entityId: id, expectedVersion: 0 });
  });

  test("update without a version field (and no skipOptimisticLock) → version_conflict", async () => {
    const { id } = unwrap(await crud.create({ email: "noversion@test.de" }, admin, tdb));

    const result = await crud.update({ id, changes: { email: "changed@test.de" } }, admin, tdb);

    expect(errorOf(result).code).toBe("version_conflict");
  });
});

const expectEntity = createEntity({
  name: "esWriteExpect",
  table: "read_es_write_expect",
  fields: {
    email: requiredText(),
    status: plainText(),
    note: plainText(),
    secret: encryptedText(),
  },
});

// `expect:` is the declarative "exactly once" guard on update(). It closes the gap for callers
// (like updateUserLifecycle) that opt out of the optimistic lock, so a "late" writer whose own
// version read is fresh never trips version_conflict.
describe("event-store-executor write-verbs — expect precondition", () => {
  const crud = executorFor(expectEntity);

  beforeAll(() => {
    configureEntityFieldEncryption(createTestEnvelopeCipher(CIPHER_KEY));
  });

  afterAll(() => {
    resetEntityFieldEncryptionCacheForTests();
  });

  const createRow = async (fields: Record<string, string>) =>
    unwrap(await crud.create(fields, admin, tdb)).id;
  const unlocked = (expected: Record<string, string | null>) => ({
    skipOptimisticLock: true,
    expect: expected,
  });
  const update = (
    id: string,
    changes: Record<string, string>,
    expected: Record<string, string | null>,
  ) => crud.update({ id, changes }, admin, tdb, unlocked(expected));
  const toRequested = { status: "Requested" };

  test("expect matching the fresh row → applies", async () => {
    const id = await createRow({ email: "match@test.de", status: "Active" });
    const result = await update(id, toRequested, { status: "Active" });
    expect(result.isSuccess).toBe(true);
  });

  test("expect not matching the fresh row → precondition_failed, row unchanged", async () => {
    const id = await createRow({ email: "stale@test.de", status: "Requested" });

    const result = await update(id, { status: "Deleted" }, { status: "Active" });

    expect(errorOf(result).code).toBe("precondition_failed");
    const rows = await query<{ status: string }>(
      `SELECT status FROM read_es_write_expect WHERE id = $1`,
      [id],
    );
    expect(rows[0]?.status).toBe("Requested");
  });

  test("expect on an unknown field or an encrypted field is a developer error naming the field", async () => {
    const id = await createRow({ email: "bad-expect@test.de" });

    await expect(update(id, toRequested, { nonexistent: "x" })).rejects.toThrow(/"nonexistent"/);
    await expect(update(id, toRequested, { secret: "x" })).rejects.toThrow(/"secret".*encrypted/);
  });

  test("multiple expect fields, one mismatches → precondition_failed", async () => {
    const id = await createRow({ email: "multi@test.de", status: "Active", note: "kept" });

    const result = await update(id, toRequested, { status: "Active", note: "different" });

    expect(errorOf(result).code).toBe("precondition_failed");
  });

  test("expect: null matches a null field, rejects a non-null one", async () => {
    const withNullNote = await createRow({ email: "null-note@test.de" });
    unwrap(await update(withNullNote, { note: "now set" }, { note: null }));

    const withNote = await createRow({ email: "present-note@test.de", note: "present" });
    const rejected = await update(withNote, { note: "overwritten" }, { note: null });
    expect(rejected.isSuccess).toBe(false);
  });

  // Both callers skip the optimistic lock (updateUserLifecycle's shape), so only the fresh expect
  // re-read at write time sees that the first caller already moved the row on.
  test("late writer: expect catches a precondition an earlier write already violated, with no version race", async () => {
    const id = await createRow({ email: "late@test.de", status: "Active" });

    unwrap(await update(id, toRequested, { status: "Active" }));
    const second = await update(id, toRequested, { status: "Active" });

    expect(errorOf(second).code).toBe("precondition_failed");
  });

  // One transaction per racer, like the dispatcher in production. On the bare pool the winner's
  // event-append and projection-update commit separately, so the loser could see a torn state.
  test("two concurrent updates with the same expect, both skipOptimisticLock → exactly one applies", async () => {
    const id = await createRow({ email: "race-expect@test.de", status: "Active" });
    const race = () =>
      inTransaction((db) =>
        crud.update({ id, changes: toRequested }, admin, db, unlocked({ status: "Active" })),
      );

    const results = await Promise.all([race(), race()]);

    const codes = loserCodes(results);
    expect(["precondition_failed", "version_conflict"]).toContain(codes[0]!);
    await expectPoolHealthy();
  });
});

const deletedIdEntity = createEntity({
  name: "esWriteDeletedId",
  table: "read_es_write_deleted_id",
  fields: { email: requiredText() },
  softDelete: true,
});

describe("event-store-executor write-verbs — explicit-id tenant isolation + soft-delete", () => {
  const crud = executorFor(deletedIdEntity);
  let otherTenantDb: TenantDb;

  beforeAll(() => {
    otherTenantDb = createTenantDb({ db: testDb.db, tenantId: TestUsers.otherTenant.tenantId });
  });

  test("create with an id already used by another tenant → conflict, tenant A's row untouched, no leak", async () => {
    // The event log is tenant-scoped and would let tenant B open its own stream at the same id,
    // but the projection's `id` primary key is shared across tenants. So this fails at the insert
    // with unique_violation, and its details must not identify tenant A's row.
    const { id } = unwrap(await crud.create({ email: "tenant-a@test.de" }, admin, tdb));

    const other = await crud.create(
      { id, email: "tenant-b@test.de" },
      TestUsers.otherTenant,
      otherTenantDb,
    );

    expect(errorOf(other).code).toBe("unique_violation");
    expect(JSON.stringify(errorOf(other).details)).not.toContain(admin.tenantId);
    const rows = await query<{ email: string }>(
      `SELECT email FROM read_es_write_deleted_id WHERE id = $1`,
      [id],
    );
    expect(rows[0]?.email).toBe("tenant-a@test.de");
  });

  test("create with the id of a soft-deleted row → version_conflict, no resurrection", async () => {
    const { id } = unwrap(await crud.create({ email: "gone@test.de" }, admin, tdb));
    unwrap(await crud.delete({ id }, admin, tdb));

    const resurrect = await crud.create({ id, email: "back-from-the-dead@test.de" }, admin, tdb);

    expect(errorOf(resurrect).code).toBe("version_conflict");
  });
});

const raceEntity = createEntity({
  name: "esWriteRace",
  table: "read_es_write_race",
  fields: { email: requiredText() },
  softDelete: true,
});

describe("event-store-executor write-verbs — concurrent version race", () => {
  const crud = executorFor(raceEntity);

  test("two concurrent updates with the same version → one wins, one version_conflict", async () => {
    const { id } = unwrap(await crud.create({ email: "race@test.de" }, admin, tdb));

    const results = await Promise.all([
      crud.update({ id, version: 1, changes: { email: "a@test.de" } }, admin, tdb),
      crud.update({ id, version: 1, changes: { email: "b@test.de" } }, admin, tdb),
    ]);

    expect(loserCodes(results)).toEqual(["version_conflict"]);
    await expectPoolHealthy();
  });

  // kumiko-framework#1778: Bun.SQL poisons the whole begin() block once a statement in it errors.
  // Without runInSavepoint in event-store-executor-write.ts the loser's transaction() rejects with
  // the raw PostgresError instead of resolving to the version_conflict writeFailure.
  test("two concurrent first-time creates of the same id inside a transaction → one succeeds, one converges to version_conflict", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const race = (email: string) => inTransaction((db) => crud.create({ id, email }, admin, db));

    const results = await Promise.all([race("a@test.de"), race("b@test.de")]);

    expect(loserCodes(results)).toEqual(["version_conflict"]);
    await expectPoolHealthy();
  });
});

const staleVersionEntity = createEntity({
  name: "esWriteStaleVersion",
  table: "read_es_write_stale_version",
  fields: { secret: encryptedText() },
  softDelete: true,
});

// version_conflict details on a lost append race: expected is the version the verb read, current
// is the stream version after the competing append.
describe("event-store-executor write-verbs — version_conflict reports the real stream version", () => {
  const crud = executorFor(staleVersionEntity);
  type RaceStep = "encrypt" | "decrypt";
  let competingAppend: { readonly step: RaceStep; readonly run: () => Promise<void> } | undefined;

  async function runCompetingAppendAt(step: RaceStep): Promise<void> {
    const race = competingAppend;
    if (race === undefined || race.step !== step) return;
    competingAppend = undefined;
    await race.run();
  }

  beforeAll(() => {
    const cipher = createTestEnvelopeCipher(CIPHER_KEY);
    // A write between the verb's stream-version read and its append is a deterministic lost race.
    // Update and restore encrypt `previous` in that window; delete keeps `previous` in plaintext,
    // so its only crypto call there is the snapshot decrypt.
    configureEntityFieldEncryption({
      decrypt: async (stored, scope) => {
        await runCompetingAppendAt("decrypt");
        return cipher.decrypt(stored, scope);
      },
      encrypt: async (plaintext, scope) => {
        await runCompetingAppendAt("encrypt");
        return cipher.encrypt(plaintext, scope);
      },
    });
  });

  afterAll(() => {
    resetEntityFieldEncryptionCacheForTests();
  });

  beforeEach(() => {
    competingAppend = undefined;
  });

  function armCompetingAppend(id: EntityId, predecessorVersion: number, step: RaceStep): void {
    competingAppend = {
      step,
      run: async () => {
        await append(testDb.db, {
          aggregateId: String(id),
          aggregateType: "esWriteStaleVersion",
          tenantId: admin.tenantId,
          expectedVersion: predecessorVersion,
          type: "esWriteStaleVersion.competing",
          payload: {},
          metadata: buildEventMetadata(admin),
        });
      },
    };
  }

  type StaleCase = {
    verb: string;
    version: number;
    step: RaceStep;
    prepare: (id: string) => Promise<unknown>;
    act: (id: string) => Promise<Outcome>;
  };
  const nothing = async () => {};
  const staleCases: StaleCase[] = [
    {
      verb: "update",
      version: 1,
      step: "encrypt",
      prepare: nothing,
      act: (id) => crud.update({ id, version: 1, changes: { secret: "changed" } }, admin, tdb),
    },
    {
      verb: "delete",
      version: 1,
      step: "decrypt",
      prepare: nothing,
      act: (id) => crud.delete({ id }, admin, tdb),
    },
    {
      verb: "restore",
      version: 2,
      step: "encrypt",
      prepare: async (id) => unwrap(await crud.delete({ id }, admin, tdb)),
      act: (id) => crud.restore({ id }, admin, tdb),
    },
  ];

  test.each(staleCases)(
    "$verb: expected = version read, current = version after the competing append",
    async ({ version, step, prepare, act }) => {
      const { id } = unwrap(await crud.create({ secret: "s" }, admin, tdb));
      await prepare(id);
      armCompetingAppend(id, version, step);

      const error = errorOf(await act(id));

      expect(error.code).toBe("version_conflict");
      expect(error.details).toMatchObject({
        expectedVersion: version,
        currentVersion: version + 1,
      });
    },
  );
});
