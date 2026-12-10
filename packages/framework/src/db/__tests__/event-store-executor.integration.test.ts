import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import {
  InMemoryKmsAdapter,
  PII_CIPHERTEXT_PREFIX,
  PII_ERASED_SENTINEL,
} from "../../crypto/index.ts";
import { asRawClient } from "../../db/query.ts";
import { createBooleanField, createEntity, createTextField } from "../../engine/index.ts";
import { FrameworkReasons } from "../../errors/index.ts";
import { loadEventsAfterVersion } from "../../event-store/event-store.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { applyEntityEvent } from "../apply-entity-event.ts";
import { resetEntityFieldEncryptionCacheForTests } from "../entity-field-encryption.ts";
import { createEventStoreExecutor, WritePurposes } from "../event-store-executor.ts";
import { buildExecutorContext } from "../event-store-executor-context.ts";
import { withEsMaintenance } from "../queries/es-maintenance.ts";
import { buildEntityTable } from "../table-builder.ts";
import { createTenantDb, type TenantDb, withExecutorManagedWrites } from "../tenant-db.ts";

const entity = createEntity({
  name: "esExecUser",
  table: "read_es_exec_users",
  fields: {
    email: createTextField({
      required: true,
      searchable: true,
      personal: false,
      reason: "test_fixture",
    }),
    firstName: createTextField({ personal: false, reason: "test_fixture" }),
    isEnabled: createBooleanField({ default: true }),
  },
  softDelete: true,
});
const table = buildEntityTable(entity);

let testDb: TestDb;
let tdb: TenantDb;
const adminUser = TestUsers.admin;

beforeAll(async () => {
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, entity, "esExecUser");
  tdb = createTenantDb({ db: testDb.db, tenantId: adminUser.tenantId });
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE kumiko_events, read_es_exec_users RESTART IDENTITY CASCADE`),
  );
});

describe("event-store-executor", () => {
  const crud = createEventStoreExecutor(table, entity, { entityName: "esExecUser" });

  test("create appends event v1 + inserts projection row", async () => {
    const result = await crud.create({ email: "test@test.de", firstName: "Test" }, adminUser, tdb);
    expect(result.isSuccess).toBe(true);
    if (!result.isSuccess) return;
    expect(result.data.isNew).toBe(true);
    expect(typeof result.data.id).toBe("string");
    expect(result.data.data["email"]).toBe("test@test.de");
    expect(result.data.data["tenantId"]).toBe(testTenantId(1));
    expect(result.data.data["version"]).toBe(1);
  });

  test("update increments version + appends event", async () => {
    const created = await crud.create({ email: "u@test.de" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("setup failed");

    const result = await crud.update(
      { id: created.data.id, version: 1, changes: { firstName: "Updated" } },
      adminUser,
      tdb,
    );
    expect(result.isSuccess).toBe(true);
    if (!result.isSuccess) return;
    expect(result.data.data["version"]).toBe(2);
    expect(result.data.data["firstName"]).toBe("Updated");
  });

  test("stale version → version_conflict", async () => {
    const created = await crud.create({ email: "v@test.de" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("setup failed");

    await crud.update(
      { id: created.data.id, version: 1, changes: { firstName: "First" } },
      adminUser,
      tdb,
    );
    const stale = await crud.update(
      { id: created.data.id, version: 1, changes: { firstName: "Stale" } },
      adminUser,
      tdb,
    );
    expect(stale.isSuccess).toBe(false);
    if (stale.isSuccess) return;
    expect(stale.error.code).toBe("version_conflict");
  });

  test("delete soft-deletes + appends event", async () => {
    const created = await crud.create({ email: "d@test.de" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("setup failed");

    const deleted = await crud.delete({ id: created.data.id }, adminUser, tdb);
    expect(deleted.isSuccess).toBe(true);

    const detail = await crud.detail({ id: created.data.id }, adminUser, tdb);
    expect(detail).toBeNull();
  });

  test("list hides soft-deleted rows; includeDeleted returns them (trash query)", async () => {
    const created = await crud.create({ email: "trash@test.de" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("setup failed");
    await crud.delete({ id: created.data.id }, adminUser, tdb);

    const live = await crud.list({}, adminUser, tdb);
    expect(live.rows.find((r) => r["id"] === created.data.id)).toBeUndefined();

    const trash = await crud.list({}, adminUser, tdb, { includeDeleted: true });
    const row = trash.rows.find((r) => r["id"] === created.data.id);
    expect(row).toBeDefined();
    expect(row?.["isDeleted"]).toBe(true);
  });
});

// Sensitive fields: passwords/tokens/IBANs must be ciphertext-at-rest
// (boot validates sensitive ⇒ pii | encrypted). The event log carries the
// table ciphertext — replay reproduces the row byte-identically. Plaintext
// never lands in permanent history; the caller-facing event echo strips the
// field entirely.
const SENSITIVE_TEST_KEY = Buffer.from("s3nS!t1vE.kP9xQ2@wN!vL$hR5yT8eU0").toString("base64");
const sensitiveEntity = createEntity({
  name: "esExecSensitive",
  table: "read_es_exec_sensitive",
  fields: {
    email: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    passwordHash: createTextField({
      personal: false,
      reason: "test_fixture",
      sensitive: true,
      encrypted: true,
    }),
    apiToken: createTextField({
      personal: false,
      reason: "test_fixture",
      sensitive: true,
      encrypted: true,
    }),
  },
  softDelete: true,
});
const sensitiveTable = buildEntityTable(sensitiveEntity);

describe("event-store-executor — sensitive fields", () => {
  const crud = createEventStoreExecutor(sensitiveTable, sensitiveEntity, {
    entityName: "esExecSensitive",
    encryption: createTestEnvelopeCipher(SENSITIVE_TEST_KEY),
  });
  // The lean-previous checks need a plain text column, which only the esExecUser entity has.
  const userCrud = createEventStoreExecutor(table, entity, { entityName: "esExecUser" });

  beforeAll(async () => {
    await unsafeCreateEntityTable(testDb.db, sensitiveEntity, "esExecSensitive");
  });

  beforeEach(async () => {
    await withEsMaintenance(testDb.db, (tx) =>
      asRawClient(tx).unsafe(
        `TRUNCATE kumiko_events, read_es_exec_sensitive RESTART IDENTITY CASCADE`,
      ),
    );
  });

  async function lastEvent<TPayload = Record<string, unknown>>(): Promise<{
    type: string;
    payload: TPayload;
  }> {
    const rows = (await asRawClient(testDb.db).unsafe(
      `SELECT type, payload FROM kumiko_events ORDER BY id DESC LIMIT 1`,
    )) as Array<{ type: string; payload: unknown }>;
    const row = rows[0];
    if (!row) throw new Error("no events in store");
    return {
      type: row["type"],
      payload: (typeof row["payload"] === "string"
        ? JSON.parse(row["payload"])
        : row["payload"]) as TPayload,
    };
  }

  test("create event payload carries sensitive fields as table ciphertext; echo strips them", async () => {
    const result = await crud.create(
      { email: "s@test.de", passwordHash: "pw-hash-123", apiToken: "tok-abc" },
      adminUser,
      tdb,
    );
    if (!result.isSuccess) throw new Error("create failed");
    // Caller-facing row: plaintext preserved.
    expect(result.data.data["passwordHash"]).toBe("pw-hash-123");
    expect(result.data.data["apiToken"]).toBe("tok-abc");

    // Event payload: ciphertext, byte-identical to the table column.
    const event = await lastEvent();
    expect(event.type).toBe("esExecSensitive.created");
    expect(event.payload["email"]).toBe("s@test.de");
    expect(event.payload["passwordHash"]).toBeDefined();
    expect(event.payload["passwordHash"]).not.toBe("pw-hash-123");
    const rawRows = (await asRawClient(testDb.db).unsafe(
      `SELECT password_hash FROM read_es_exec_sensitive WHERE email = 's@test.de' LIMIT 1`,
    )) as Array<{ password_hash: string }>;
    expect(event.payload["passwordHash"]).toBe(rawRows[0]!.password_hash);

    // Caller-facing event echo stays stripped.
    if (!result.data.event) throw new Error("no event echo");
    expect(result.data.event.payload["passwordHash"]).toBeUndefined();
    expect(result.data.event.payload["apiToken"]).toBeUndefined();
  });

  test("update event carries ciphertext in changes; previous holds changed plain keys but no sensitive one", async () => {
    const created = await crud.create(
      { email: "u@test.de", passwordHash: "old-hash", apiToken: "old-tok" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const result = await crud.update(
      {
        id: created.data.id,
        version: 1,
        changes: { passwordHash: "new-hash", email: "u2@test.de" },
      },
      adminUser,
      tdb,
    );
    if (!result.isSuccess) throw new Error("update failed");

    const event = await lastEvent<{
      changes: { email?: string; passwordHash?: string };
      previous: { email?: string; passwordHash?: string; apiToken?: string };
    }>();
    expect(event.type).toBe("esExecSensitive.updated");
    // Changes: email plaintext (public), passwordHash ciphertext.
    expect(event.payload.changes.email).toBe("u2@test.de");
    expect(event.payload.changes.passwordHash).toBeDefined();
    expect(event.payload.changes.passwordHash).not.toBe("new-hash");
    // Previous: the old value of the changed plain key only; the replaced secret does not survive.
    expect(event.payload.previous.email).toBe("u@test.de");
    expect(event.payload.previous).not.toHaveProperty("passwordHash");
    expect(event.payload.previous).not.toHaveProperty("apiToken");

    // Caller-facing event echo stays stripped.
    if (!result.data.event) throw new Error("no event echo");
    const echoPayload = result.data.event.payload as {
      changes: Record<string, unknown>;
      previous: Record<string, unknown>;
    };
    expect(echoPayload.changes["passwordHash"]).toBeUndefined();
    expect(echoPayload.previous["passwordHash"]).toBeUndefined();
    expect(echoPayload.previous["apiToken"]).toBeUndefined();
  });

  test("update leaves an unchanged long text out of the stored previous", async () => {
    const longText = "long-unchanged-text ".repeat(200);
    const created = await userCrud.create(
      { email: "long@test.de", firstName: longText },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const result = await userCrud.update(
      { id: created.data.id, version: 1, changes: { email: "long2@test.de" } },
      adminUser,
      tdb,
    );
    if (!result.isSuccess) throw new Error("update failed");

    const event = await lastEvent<{ previous: Record<string, unknown> }>();
    expect(event.type).toBe("esExecUser.updated");
    expect(event.payload.previous).toEqual({ email: "long@test.de" });
    expect(result.data.previous["firstName"]).toBe(longText);
  });

  test("update stores the old value of a moved key in previous so a projection can undo it", async () => {
    const created = await userCrud.create(
      { email: "move@test.de", firstName: "old-parent" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const result = await userCrud.update(
      { id: created.data.id, version: 1, changes: { firstName: "new-parent" } },
      adminUser,
      tdb,
    );
    if (!result.isSuccess) throw new Error("update failed");

    const event = await lastEvent<{
      changes: Record<string, unknown>;
      previous: Record<string, unknown>;
    }>();
    expect(event.payload.changes).toEqual({ firstName: "new-parent" });
    expect(event.payload.previous).toEqual({ firstName: "old-parent" });
  });

  test("delete event keeps plaintext columns and drops sensitive ones from previous", async () => {
    const created = await crud.create(
      { email: "d@test.de", passwordHash: "pw", apiToken: "tk" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    await crud.delete({ id: created.data.id }, adminUser, tdb);

    type SensitivePrevious = {
      previous: { email?: string; passwordHash?: string; apiToken?: string };
    };
    const event = await lastEvent<SensitivePrevious>();
    expect(event.type).toBe("esExecSensitive.deleted");
    expect(event.payload.previous.email).toBe("d@test.de");
    expect(event.payload.previous).not.toHaveProperty("passwordHash");
    expect(event.payload.previous).not.toHaveProperty("apiToken");
    expect(event.payload.previous).toMatchObject({ id: created.data.id });
  });

  test("restore event keeps the row in previous but drops sensitive fields", async () => {
    const created = await crud.create(
      { email: "r@test.de", passwordHash: "pw", apiToken: "tk" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");
    await crud.delete({ id: created.data.id }, adminUser, tdb);

    await crud.restore({ id: created.data.id }, adminUser, tdb);

    type SensitivePrevious = {
      previous: { email?: string; passwordHash?: string; apiToken?: string };
    };
    const event = await lastEvent<SensitivePrevious>();
    expect(event.type).toBe("esExecSensitive.restored");
    expect(event.payload.previous.email).toBe("r@test.de");
    expect(event.payload.previous).not.toHaveProperty("passwordHash");
    expect(event.payload.previous).not.toHaveProperty("apiToken");
  });
});

describe("event-store-executor — detail and list read one consistent row", () => {
  const crud = createEventStoreExecutor(table, entity, { entityName: "esExecUser" });

  // A's detail() reads row and stream version; B commits an update in between
  // the two reads of the old implementation. Handing out (old row, new
  // version) lets A's update pass the optimistic lock and overwrite B.
  test("concurrent update during detail(): A's update on detail.version conflicts, B's write survives", async () => {
    const created = await crud.create({ email: "race@test.de", firstName: "orig" }, adminUser, tdb);
    expect(created.isSuccess).toBe(true);
    if (!created.isSuccess) return;
    const id = created.data.id;

    let afterNextStatement: (() => Promise<void>) | undefined;
    const hookedDb = new Proxy(testDb.db, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        if (prop !== "unsafe") return value.bind(target);
        return async (...args: unknown[]) => {
          const result = await value.apply(target, args);
          const hook = afterNextStatement;
          afterNextStatement = undefined;
          if (hook) await hook();
          return result;
        };
      },
    });
    const tdbA = createTenantDb({ db: hookedDb, tenantId: adminUser.tenantId });

    afterNextStatement = async () => {
      const b = await crud.update({ id, version: 1, changes: { firstName: "B" } }, adminUser, tdb);
      expect(b.isSuccess).toBe(true);
      if (b.isSuccess) expect(b.data.data["version"]).toBe(2);
    };
    const detailA = await crud.detail({ id }, adminUser, tdbA);
    expect(afterNextStatement).toBeUndefined();
    expect(detailA).not.toBeNull();

    const updateA = await crud.update(
      { id, version: Number(detailA?.["version"]), changes: { firstName: "A" } },
      adminUser,
      tdb,
    );
    expect(updateA.isSuccess).toBe(false);
    if (updateA.isSuccess) return;
    expect(updateA.error.code).toBe("version_conflict");

    const after = await crud.detail({ id }, adminUser, tdb);
    expect(after?.["firstName"]).toBe("B");
  });

  test("concurrent update during list(): row and version come from the same snapshot", async () => {
    const created = await crud.create(
      { email: "list-race@test.de", firstName: "orig" },
      adminUser,
      tdb,
    );
    expect(created.isSuccess).toBe(true);
    if (!created.isSuccess) return;
    const id = created.data.id;

    let afterNextStatement: (() => Promise<void>) | undefined;
    const hookedDb = new Proxy(testDb.db, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        if (prop !== "unsafe") return value.bind(target);
        return async (...args: unknown[]) => {
          const result = await value.apply(target, args);
          const hook = afterNextStatement;
          afterNextStatement = undefined;
          if (hook) await hook();
          return result;
        };
      },
    });
    const tdbA = createTenantDb({ db: hookedDb, tenantId: adminUser.tenantId });

    afterNextStatement = async () => {
      const b = await crud.update({ id, version: 1, changes: { firstName: "B" } }, adminUser, tdb);
      expect(b.isSuccess).toBe(true);
    };
    const listed = await crud.list({ limit: 10 }, adminUser, tdbA);

    expect(afterNextStatement).toBeUndefined();
    expect(listed.rows.map((r) => [r["firstName"], r["version"]])).toEqual([["orig", 1]]);
  });
});

const ENCRYPTION_TEST_KEY = Buffer.from("a]bJm#kP9xQ2@wN!vL$hR5yT8eU0iO3f").toString("base64");
const encryptedEntity = createEntity({
  name: "esExecEncrypted",
  table: "read_es_exec_encrypted",
  fields: {
    email: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    secretNote: createTextField({ personal: false, reason: "test_fixture", encrypted: true }),
  },
});
const encryptedTable = buildEntityTable(encryptedEntity);

const encryptedSoftDeleteEntity = createEntity({
  name: "esExecEncSoft",
  table: "read_es_exec_enc_soft",
  fields: {
    email: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    secretNote: createTextField({ personal: false, reason: "test_fixture", encrypted: true }),
  },
  softDelete: true,
});
const encryptedSoftDeleteTable = buildEntityTable(encryptedSoftDeleteEntity);

describe("event-store-executor — encrypted fields", () => {
  const encryption = createTestEnvelopeCipher(ENCRYPTION_TEST_KEY);
  const crud = createEventStoreExecutor(encryptedTable, encryptedEntity, {
    entityName: "esExecEncrypted",
    encryption,
  });

  const softDeleteCrud = createEventStoreExecutor(
    encryptedSoftDeleteTable,
    encryptedSoftDeleteEntity,
    { entityName: "esExecEncSoft", encryption },
  );

  beforeAll(async () => {
    resetEntityFieldEncryptionCacheForTests();
    await unsafeCreateEntityTable(testDb.db, encryptedEntity, "esExecEncrypted");
    await unsafeCreateEntityTable(testDb.db, encryptedSoftDeleteEntity, "esExecEncSoft");
  });

  beforeEach(async () => {
    await withEsMaintenance(testDb.db, (tx) =>
      asRawClient(tx).unsafe(
        `TRUNCATE kumiko_events, read_es_exec_encrypted, read_es_exec_enc_soft RESTART IDENTITY CASCADE`,
      ),
    );
  });

  test("stores ciphertext in DB and returns plaintext on read", async () => {
    const plaintext = "super-secret-note";
    const result = await crud.create(
      { email: "enc@test.de", secretNote: plaintext },
      adminUser,
      tdb,
    );
    if (!result.isSuccess) throw new Error("create failed");
    expect(result.data.data["secretNote"]).toBe(plaintext);

    const rawRows = (await asRawClient(testDb.db).unsafe(
      `SELECT secret_note FROM read_es_exec_encrypted WHERE email = 'enc@test.de' LIMIT 1`,
    )) as Array<{ secret_note: string }>;
    expect(rawRows[0]?.secret_note).toBeDefined();
    expect(rawRows[0]!.secret_note).not.toBe(plaintext);

    const detail = await crud.detail({ id: result.data.id }, adminUser, tdb);
    expect(detail?.["secretNote"]).toBe(plaintext);
  });

  test("update encrypts changed encrypted field", async () => {
    const created = await crud.create(
      { email: "upd-enc@test.de", secretNote: "old-note" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const updated = await crud.update(
      {
        id: created.data.id,
        version: 1,
        changes: { secretNote: "new-note" },
      },
      adminUser,
      tdb,
    );
    if (!updated.isSuccess) throw new Error("update failed");
    expect(updated.data.data["secretNote"]).toBe("new-note");
  });

  test("update WITHOUT skipUnchanged still re-encrypts a resubmitted-but-unchanged encrypted field (KEK-rotation/backfill contract)", async () => {
    // Regression guard: direct executor.update() callers that don't opt into
    // skipUnchanged rely on today's always-re-encrypt behavior to force a
    // fresh ciphertext for an unchanged plaintext — e.g. auth-mfa's
    // KEK-rotation job (reencrypt.job.ts) and the user-data-rights
    // backfill both resubmit the CURRENT value on purpose to land a real
    // event. A blanket value-diff here would silently break both.
    const created = await crud.create(
      { email: "force-enc@test.de", secretNote: "same-note" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const before = (await asRawClient(testDb.db).unsafe(
      `SELECT secret_note FROM read_es_exec_encrypted WHERE email = 'force-enc@test.de' LIMIT 1`,
    )) as Array<{ secret_note: string }>;

    const updated = await crud.update(
      { id: created.data.id, version: 1, changes: { secretNote: "same-note" } },
      adminUser,
      tdb,
    );
    if (!updated.isSuccess) throw new Error("update failed");

    const after = (await asRawClient(testDb.db).unsafe(
      `SELECT secret_note FROM read_es_exec_encrypted WHERE email = 'force-enc@test.de' LIMIT 1`,
    )) as Array<{ secret_note: string }>;

    // Fresh AEAD nonce per encrypt call → different ciphertext even though
    // the plaintext is identical. Byte-identical would mean the write was
    // skipped, which is exactly what would break KEK rotation.
    expect(after[0]?.secret_note).toBeDefined();
    expect(after[0]?.secret_note).not.toBe(before[0]?.secret_note);
  });

  test("update with skipUnchanged: true omits a resubmitted-but-unchanged encrypted field — no phantom re-encrypt", async () => {
    const created = await crud.create(
      { email: "noop-enc@test.de", secretNote: "same-note" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const before = (await asRawClient(testDb.db).unsafe(
      `SELECT secret_note FROM read_es_exec_encrypted WHERE email = 'noop-enc@test.de' LIMIT 1`,
    )) as Array<{ secret_note: string }>;

    const updated = await crud.update(
      {
        id: created.data.id,
        version: 1,
        changes: { secretNote: "same-note", email: "noop-enc-2@test.de" },
      },
      adminUser,
      tdb,
      { skipUnchanged: true },
    );
    if (!updated.isSuccess) throw new Error("update failed");

    const after = (await asRawClient(testDb.db).unsafe(
      `SELECT secret_note FROM read_es_exec_encrypted WHERE email = 'noop-enc-2@test.de' LIMIT 1`,
    )) as Array<{ secret_note: string }>;

    // Re-encrypting the same plaintext produces a fresh AEAD nonce → a
    // different ciphertext even for an unchanged value. Byte-identical
    // ciphertext proves the column was never touched by this update.
    expect(after[0]?.secret_note).toBe(before[0]?.secret_note);

    const rows = (await asRawClient(testDb.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE type = 'esExecEncrypted.updated' ORDER BY id DESC LIMIT 1`,
    )) as Array<{ payload: { changes?: Record<string, unknown> } }>;
    expect(rows[0]?.payload.changes).not.toHaveProperty("secretNote");
  });

  test("update's persisted event carries ciphertext (not plaintext) for a changed encrypted field in `previous`", async () => {
    // Regression: `previous` in the STORED event came from loadById(), which
    // decrypts — appending it unchanged would put the plaintext of an
    // `encrypted` field into the immutable kumiko_events log even though the
    // row itself is stored as ciphertext.
    const created = await crud.create(
      { email: "prev-enc@test.de", secretNote: "old-plaintext-note" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const updated = await crud.update(
      { id: created.data.id, version: 1, changes: { secretNote: "new-plaintext-note" } },
      adminUser,
      tdb,
    );
    if (!updated.isSuccess) throw new Error("update failed");

    const rows = (await asRawClient(testDb.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE type = 'esExecEncrypted.updated' ORDER BY id DESC LIMIT 1`,
    )) as Array<{ payload: { previous?: { secretNote?: string } } }>;
    const storedPrevious = rows[0]?.payload.previous?.secretNote;
    expect(storedPrevious).toBeDefined();
    expect(storedPrevious).not.toBe("old-plaintext-note");
  });

  test("update of an unrelated field leaves the encrypted field out of previous", async () => {
    const created = await crud.create(
      { email: "prev-unrelated@test.de", secretNote: "kept-note" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const updated = await crud.update(
      { id: created.data.id, version: 1, changes: { email: "prev-unrelated-2@test.de" } },
      adminUser,
      tdb,
    );
    if (!updated.isSuccess) throw new Error("update failed");

    const rows = (await asRawClient(testDb.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE type = 'esExecEncrypted.updated' ORDER BY id DESC LIMIT 1`,
    )) as Array<{ payload: { previous?: Record<string, unknown> } }>;
    expect(rows[0]?.payload.previous).not.toHaveProperty("secretNote");
  });

  test("delete's persisted event leaves an encrypted field out of `previous`", async () => {
    const created = await crud.create(
      { email: "del-enc@test.de", secretNote: "delete-plaintext-note" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const deleted = await crud.delete({ id: created.data.id }, adminUser, tdb);
    if (!deleted.isSuccess) throw new Error("delete failed");

    const rows = (await asRawClient(testDb.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE type = 'esExecEncrypted.deleted' ORDER BY id DESC LIMIT 1`,
    )) as Array<{ payload: { previous?: Record<string, unknown> } }>;
    expect(rows[0]?.payload.previous).toBeDefined();
    expect(rows[0]?.payload.previous?.["email"]).toBe("del-enc@test.de");
    expect(rows[0]?.payload.previous).not.toHaveProperty("secretNote");
    expect(JSON.stringify(rows[0]?.payload)).not.toContain("delete-plaintext-note");
  });

  test("restore returns plaintext (data + previous) for an encrypted field, not ciphertext (725/2)", async () => {
    // Regression: restore() read `restored`/`data` straight from
    // applyEntityEvent/selectMany (both ciphertext for an `encrypted` field)
    // and returned them without decryptForRead — unlike create/update/list/
    // detail, which all decrypt before handing the row to the caller.
    const created = await softDeleteCrud.create(
      { email: "restore-enc@test.de", secretNote: "restore-plaintext-note" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const deleted = await softDeleteCrud.delete({ id: created.data.id }, adminUser, tdb);
    if (!deleted.isSuccess) throw new Error("delete failed");

    const restored = await softDeleteCrud.restore({ id: created.data.id }, adminUser, tdb);
    if (!restored.isSuccess) throw new Error("restore failed");

    expect(restored.data.data["secretNote"]).toBe("restore-plaintext-note");
    expect(restored.data.previous?.["secretNote"]).toBe("restore-plaintext-note");
  });

  // list decrypted BEFORE the snake→camel coercion, so any multi-word
  // encrypted/pii field (secret_note vs secretNote) came back as raw
  // ciphertext to the caller.
  test("list() returns plaintext for camelCase encrypted fields", async () => {
    const created = await crud.create(
      { email: "list-enc@test.de", secretNote: "list-plaintext-note" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const list = await crud.list({}, adminUser, tdb);
    const listed = list.rows.find((r) => r["id"] === created.data.id);
    expect(listed?.["secretNote"]).toBe("list-plaintext-note");
  });
});

// PII subject encryption (crypto-shredding): pii/userOwned/
// tenantOwned fields are encrypted with the erase subject's DEK. Event
// payload AND projection row carry ciphertext (live == rebuild); erasing the
// subject key renders every value as the [[erased]] sentinel without
// touching the immutable log.
const piiEntity = createEntity({
  name: "esExecPii",
  table: "read_es_exec_pii",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "none" }),
    note: createTextField({
      personal: { of: "authorId", whenAbsent: "tenant" },
      find: "none",
    }),
    authorId: createTextField({ personal: false, reason: "test_fixture" }),
    plain: createTextField({ personal: false, reason: "test_fixture" }),
  },
});
const piiTable = buildEntityTable(piiEntity);

describe("event-store-executor — pii subject encryption", () => {
  const kms = new InMemoryKmsAdapter();
  const crud = createEventStoreExecutor(piiTable, piiEntity, {
    entityName: "esExecPii",
    kms,
  });

  beforeAll(async () => {
    await unsafeCreateEntityTable(testDb.db, piiEntity, "esExecPii");
  });

  beforeEach(async () => {
    await withEsMaintenance(testDb.db, (tx) =>
      asRawClient(tx).unsafe(`TRUNCATE kumiko_events, read_es_exec_pii RESTART IDENTITY CASCADE`),
    );
  });

  test("create: projection row + event payload are ciphertext, API reads plaintext", async () => {
    const result = await crud.create({ email: "pii@test.de", plain: "visible" }, adminUser, tdb);
    if (!result.isSuccess) throw new Error("create failed");
    expect(result.data.data["email"]).toBe("pii@test.de");

    const rawRows = (await asRawClient(testDb.db).unsafe(
      `SELECT email, plain FROM read_es_exec_pii LIMIT 1`,
    )) as Array<{ email: string; plain: string }>;
    expect(rawRows[0]!.email).toStartWith(`${PII_CIPHERTEXT_PREFIX}user:${result.data.id}:`);
    expect(rawRows[0]!.plain).toBe("visible");

    const events = (await asRawClient(testDb.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE type = 'esExecPii.created' LIMIT 1`,
    )) as Array<{ payload: { email?: string } }>;
    expect(events[0]?.payload.email).toStartWith(PII_CIPHERTEXT_PREFIX);

    const detail = await crud.detail({ id: result.data.id }, adminUser, tdb);
    expect(detail?.["email"]).toBe("pii@test.de");
    const list = await crud.list({}, adminUser, tdb);
    expect(list.rows[0]?.["email"]).toBe("pii@test.de");
  });

  test("userOwned update without ownerField in changes resolves via the merged row", async () => {
    const created = await crud.create(
      { email: "owner@test.de", note: "v1", authorId: TestUsers.admin.id },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const updated = await crud.update(
      { id: created.data.id, version: 1, changes: { note: "v2" } },
      adminUser,
      tdb,
    );
    if (!updated.isSuccess) throw new Error("update failed");
    expect(updated.data.data["note"]).toBe("v2");

    const rawRows = (await asRawClient(testDb.db).unsafe(
      `SELECT note FROM read_es_exec_pii LIMIT 1`,
    )) as Array<{ note: string }>;
    expect(rawRows[0]!.note).toStartWith(`${PII_CIPHERTEXT_PREFIX}user:${TestUsers.admin.id}:`);
  });

  test("eraseKey: detail renders the sentinel, stored events stay byte-identical", async () => {
    const created = await crud.create({ email: "forget@test.de" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");

    const eventsBefore = (await asRawClient(testDb.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE type = 'esExecPii.created' LIMIT 1`,
    )) as Array<{ payload: { email?: string } }>;

    await kms.eraseKey({ kind: "user", userId: String(created.data.id) });

    const detail = await crud.detail({ id: created.data.id }, adminUser, tdb);
    expect(detail?.["email"]).toBe(PII_ERASED_SENTINEL);

    const eventsAfter = (await asRawClient(testDb.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE type = 'esExecPii.created' LIMIT 1`,
    )) as Array<{ payload: { email?: string } }>;
    expect(eventsAfter[0]?.payload.email).toBe(eventsBefore[0]!.payload.email!);
  });

  test("rebuild after erase resurrects no plaintext (replay writes ciphertext, reads render sentinel)", async () => {
    const created = await crud.create({ email: "rebuild@test.de" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    await kms.eraseKey({ kind: "user", userId: String(created.data.id) });

    // Same code path rebuildProjection replays: applyEntityEvent on the
    // PERSISTED event (ciphertext payload). The response echo carries the
    // plaintext payload and must not be used as a replay source.
    const responseEvent = created.data.event as { payload: Record<string, unknown> } | undefined;
    expect(responseEvent?.payload["email"]).toBe("rebuild@test.de");
    await asRawClient(testDb.db).unsafe(`TRUNCATE read_es_exec_pii RESTART IDENTITY CASCADE`);
    const [storedEvent] = await loadEventsAfterVersion(
      testDb.db,
      String(created.data.id),
      adminUser.tenantId,
      0,
    );
    if (!storedEvent) throw new Error("no persisted event for the aggregate");
    const applied = await applyEntityEvent(
      storedEvent,
      piiTable,
      piiEntity,
      withExecutorManagedWrites(testDb.db),
    );
    expect(applied.kind).toBe("applied");

    const rawRows = (await asRawClient(testDb.db).unsafe(
      `SELECT email FROM read_es_exec_pii LIMIT 1`,
    )) as Array<{ email: string }>;
    expect(rawRows[0]!.email).toStartWith(PII_CIPHERTEXT_PREFIX);
    expect(rawRows[0]!.email).not.toContain("rebuild@test.de");

    const detail = await crud.detail({ id: created.data.id }, adminUser, tdb);
    expect(detail?.["email"]).toBe(PII_ERASED_SENTINEL);
  });

  test("without a kms adapter the engine is off: plaintext row", async () => {
    const plainCrud = createEventStoreExecutor(piiTable, piiEntity, {
      entityName: "esExecPii",
    });
    const created = await plainCrud.create({ email: "off@test.de" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");

    const rawRows = (await asRawClient(testDb.db).unsafe(
      `SELECT email FROM read_es_exec_pii LIMIT 1`,
    )) as Array<{ email: string }>;
    expect(rawRows[0]!.email).toBe("off@test.de");
  });
});

const piiSoftEntity = createEntity({
  name: "esExecPiiSoft",
  table: "read_es_exec_pii_soft",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "none" }),
    secretNote: createTextField({ personal: false, reason: "test_fixture", encrypted: true }),
    ownerId: createTextField({ personal: false, reason: "test_fixture" }),
    ownerSecret: createTextField({ encrypted: true, personal: { of: "ownerId" }, find: "none" }),
  },
  softDelete: true,
});
const piiSoftTable = buildEntityTable(piiSoftEntity);

type KeyState = "existing-key" | "never-keyed";
const KEY_STATES: KeyState[] = ["existing-key", "never-keyed"];

describe("event-store-executor — restore re-encrypts pii in previous", () => {
  const encryption = createTestEnvelopeCipher(ENCRYPTION_TEST_KEY);
  const kms = new InMemoryKmsAdapter();
  const plainCrud = createEventStoreExecutor(piiSoftTable, piiSoftEntity, {
    entityName: "esExecPiiSoft",
    encryption,
  });
  const kmsCrud = createEventStoreExecutor(piiSoftTable, piiSoftEntity, {
    entityName: "esExecPiiSoft",
    encryption,
    kms,
  });
  const readContext = buildExecutorContext(piiSoftTable, piiSoftEntity, {
    entityName: "esExecPiiSoft",
    encryption,
    kms,
  });

  beforeAll(async () => {
    resetEntityFieldEncryptionCacheForTests();
    await unsafeCreateEntityTable(testDb.db, piiSoftEntity, "esExecPiiSoft");
  });

  beforeEach(async () => {
    await withEsMaintenance(testDb.db, (tx) =>
      asRawClient(tx).unsafe(
        `TRUNCATE kumiko_events, read_es_exec_pii_soft RESTART IDENTITY CASCADE`,
      ),
    );
  });

  async function loadStoredRestoredPrevious(): Promise<Record<string, unknown>> {
    const rows = (await asRawClient(testDb.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE type = 'esExecPiiSoft.restored' ORDER BY id DESC LIMIT 1`,
    )) as Array<{ payload: { previous: Record<string, unknown> } }>;
    const payload = rows[0]?.payload;
    if (!payload) throw new Error("no restored event stored");
    const serialized = JSON.stringify(payload);
    for (const leaked of ["prekms@test.de", "prekms-note", "prekms-owner-secret"]) {
      expect(serialized).not.toContain(leaked);
    }
    for (const leaked of ["kms@test.de", "kms-note", "kms-owner-secret"]) {
      expect(serialized).not.toContain(leaked);
    }
    return payload.previous;
  }

  test("pre-KMS row: restored event previous carries ciphertext", async () => {
    const created = await plainCrud.create(
      {
        email: "prekms@test.de",
        secretNote: "prekms-note",
        ownerId: adminUser.id,
        ownerSecret: "prekms-owner-secret",
      },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");
    const deleted = await plainCrud.delete({ id: created.data.id }, adminUser, tdb);
    if (!deleted.isSuccess) throw new Error("delete failed");

    const restored = await kmsCrud.restore({ id: created.data.id }, adminUser, tdb);
    if (!restored.isSuccess) throw new Error("restore failed");
    expect(restored.data.data["email"]).toBe("prekms@test.de");
    expect(restored.data.previous?.["email"]).toBe("prekms@test.de");
    expect(restored.data.previous?.["secretNote"]).toBe("prekms-note");

    const storedPrevious = await loadStoredRestoredPrevious();
    expect(String(storedPrevious["email"])).toStartWith(PII_CIPHERTEXT_PREFIX);
    expect(String(storedPrevious["ownerSecret"])).toStartWith(PII_CIPHERTEXT_PREFIX);

    const decrypted = await readContext.decryptForRead(storedPrevious);
    expect(decrypted["email"]).toBe("prekms@test.de");
    expect(decrypted["secretNote"]).toBe("prekms-note");
    expect(decrypted["ownerSecret"]).toBe("prekms-owner-secret");
  });

  test("KMS row: restored previous decrypts back without double-wrapping", async () => {
    const created = await kmsCrud.create(
      {
        email: "kms@test.de",
        secretNote: "kms-note",
        ownerId: adminUser.id,
        ownerSecret: "kms-owner-secret",
      },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");
    const deleted = await kmsCrud.delete({ id: created.data.id }, adminUser, tdb);
    if (!deleted.isSuccess) throw new Error("delete failed");
    const restored = await kmsCrud.restore({ id: created.data.id }, adminUser, tdb);
    if (!restored.isSuccess) throw new Error("restore failed");

    const storedPrevious = await loadStoredRestoredPrevious();
    expect(String(storedPrevious["email"])).toStartWith(PII_CIPHERTEXT_PREFIX);

    const decrypted = await readContext.decryptForRead(storedPrevious);
    expect(decrypted["email"]).toBe("kms@test.de");
    expect(decrypted["secretNote"]).toBe("kms-note");
    expect(decrypted["ownerSecret"]).toBe("kms-owner-secret");
  });

  async function expectRestoreRefusedAndNothingStored(id: EntityId): Promise<void> {
    const result = await kmsCrud.restore({ id }, adminUser, tdb);

    expect(result.isSuccess).toBe(false);
    if (result.isSuccess) return;
    expect(result.error.details).toMatchObject({ reason: FrameworkReasons.subjectErased });
    const rows = (await asRawClient(testDb.db).unsafe(
      `SELECT is_deleted FROM read_es_exec_pii_soft WHERE id = '${id}'`,
    )) as Array<{ is_deleted: boolean }>;
    expect(rows[0]?.is_deleted).toBe(true);
    const restoredEvents = (await asRawClient(testDb.db).unsafe(
      `SELECT id FROM kumiko_events WHERE type = 'esExecPiiSoft.restored' AND aggregate_id = '${id}'`,
    )) as Array<{ id: unknown }>;
    expect(restoredEvents).toHaveLength(0);
  }

  test.each(KEY_STATES)(
    "erased subject key (%s): restore of a pre-KMS plaintext row fails with subject-erased and stores nothing",
    async (keyState) => {
      const created = await plainCrud.create(
        { email: "prekms@test.de", ownerId: adminUser.id },
        adminUser,
        tdb,
      );
      if (!created.isSuccess) throw new Error("create failed");
      const deleted = await plainCrud.delete({ id: created.data.id }, adminUser, tdb);
      if (!deleted.isSuccess) throw new Error("delete failed");
      await eraseSubjectKey(created.data.id, keyState);

      await expectRestoreRefusedAndNothingStored(created.data.id);
    },
  );

  test("erased subject: restore of a KMS row succeeds and stores the sentinel in previous", async () => {
    const created = await kmsCrud.create(
      { email: "kms@test.de", ownerId: adminUser.id },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");
    const deleted = await kmsCrud.delete({ id: created.data.id }, adminUser, tdb);
    if (!deleted.isSuccess) throw new Error("delete failed");
    await kms.eraseKey({ kind: "user", userId: String(created.data.id) });

    const restored = await kmsCrud.restore({ id: created.data.id }, adminUser, tdb);

    expect(restored.isSuccess).toBe(true);
    const storedPrevious = await loadStoredRestoredPrevious();
    expect(storedPrevious["email"]).toBe(PII_ERASED_SENTINEL);
  });

  async function eraseSubjectKey(id: EntityId, keyState: KeyState): Promise<void> {
    const subject = { kind: "user", userId: String(id) } as const;
    if (keyState === "existing-key") await kms.createKey(subject);
    await kms.eraseKey(subject);
  }

  async function createPreKmsRowWithErasedSubject(keyState: KeyState): Promise<EntityId> {
    const created = await plainCrud.create(
      { email: "prekms@test.de", ownerId: adminUser.id },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");
    await eraseSubjectKey(created.data.id, keyState);
    return created.data.id;
  }

  async function loadStoredPrevious(type: string, id: EntityId): Promise<Record<string, unknown>> {
    const rows = (await asRawClient(testDb.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE type = '${type}' AND aggregate_id = '${id}' ORDER BY id DESC LIMIT 1`,
    )) as Array<{ payload: { previous: Record<string, unknown> } }>;
    const payload = rows[0]?.payload;
    if (!payload) throw new Error(`no ${type} event stored`);
    expect(JSON.stringify(payload)).not.toContain("prekms@test.de");
    return payload.previous;
  }

  test.each(KEY_STATES)(
    "erased subject (%s): update fails without a writePurpose, erasure update stores the sentinel in previous",
    async (keyState) => {
      const id = await createPreKmsRowWithErasedSubject(keyState);
      const changes = { email: "after-erasure@test.de" };

      await expect(
        kmsCrud.update({ id, changes }, adminUser, tdb, { skipOptimisticLock: true }),
      ).rejects.toMatchObject({ details: { reason: FrameworkReasons.subjectErased } });

      const updated = await kmsCrud.update({ id, changes }, adminUser, tdb, {
        skipOptimisticLock: true,
        writePurpose: WritePurposes.erasure,
      });

      expect(updated.isSuccess).toBe(true);
      const previous = await loadStoredPrevious("esExecPiiSoft.updated", id);
      expect(previous["email"]).toBe(PII_ERASED_SENTINEL);
    },
  );

  test.each(KEY_STATES)(
    "erased subject (%s): erasure update leaves other subjects' fields encrypted",
    async (keyState) => {
      const id = await createPreKmsRowWithErasedSubject(keyState);

      const updated = await kmsCrud.update(
        { id, changes: { ownerSecret: "owner-secret-after" } },
        adminUser,
        tdb,
        { skipOptimisticLock: true, writePurpose: WritePurposes.erasure },
      );

      expect(updated.isSuccess).toBe(true);
      const rows = (await asRawClient(testDb.db).unsafe(
        `SELECT payload FROM kumiko_events WHERE type = 'esExecPiiSoft.updated' AND aggregate_id = '${id}'`,
      )) as Array<{ payload: { changes: Record<string, unknown> } }>;
      expect(String(rows[0]?.payload.changes["ownerSecret"])).toStartWith(PII_CIPHERTEXT_PREFIX);
    },
  );

  test.each(KEY_STATES)(
    "erased subject (%s): forget succeeds on a pre-KMS plaintext row, removes it and stores no personal field",
    async (keyState) => {
      const id = await createPreKmsRowWithErasedSubject(keyState);

      const forgotten = await kmsCrud.forget({ id }, adminUser, tdb);

      expect(forgotten.isSuccess).toBe(true);
      const rows = (await asRawClient(testDb.db).unsafe(
        `SELECT id FROM read_es_exec_pii_soft WHERE id = '${id}'`,
      )) as Array<{ id: unknown }>;
      expect(rows).toHaveLength(0);
      const previous = await loadStoredPrevious("esExecPiiSoft.forgotten", id);
      expect(previous).not.toHaveProperty("email");
    },
  );

  test.each(KEY_STATES)(
    "erased subject (%s): delete without a writePurpose succeeds and stores no personal field",
    async (keyState) => {
      const id = await createPreKmsRowWithErasedSubject(keyState);

      const deleted = await kmsCrud.delete({ id }, adminUser, tdb);

      expect(deleted.isSuccess).toBe(true);
      const previous = await loadStoredPrevious("esExecPiiSoft.deleted", id);
      expect(previous).not.toHaveProperty("email");
      await expectRestoreRefusedAndNothingStored(id);
    },
  );

  test("forget of a KMS row stores no personal field and no ciphertext in previous", async () => {
    const created = await kmsCrud.create(
      {
        email: "forget-kms@test.de",
        secretNote: "forget-kms-note",
        ownerId: adminUser.id,
        ownerSecret: "forget-kms-owner-secret",
      },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const forgotten = await kmsCrud.forget({ id: created.data.id }, adminUser, tdb);
    if (!forgotten.isSuccess) throw new Error("forget failed");

    const previous = await loadStoredPrevious("esExecPiiSoft.forgotten", created.data.id);
    expect(previous).not.toHaveProperty("email");
    expect(previous).not.toHaveProperty("secretNote");
    expect(previous).not.toHaveProperty("ownerSecret");
    expect(previous).toHaveProperty("id");
    expect(previous).toHaveProperty("isDeleted");
    expect(JSON.stringify(previous)).not.toContain(PII_CIPHERTEXT_PREFIX);
  });

  test.each(KEY_STATES)(
    "erased subject (%s): after an erasure delete, restore stays refused",
    async (keyState) => {
      const id = await createPreKmsRowWithErasedSubject(keyState);

      const deleted = await kmsCrud.delete({ id }, adminUser, tdb, {
        writePurpose: WritePurposes.erasure,
      });

      expect(deleted.isSuccess).toBe(true);
      await expectRestoreRefusedAndNothingStored(id);
    },
  );
});
