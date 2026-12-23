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

const plainText = () => createTextField({ personal: false, reason: "test_fixture" });
const requiredEmail = () =>
  createTextField({ required: true, personal: false, reason: "test_fixture" });
const encryptedText = () =>
  createTextField({ personal: false, reason: "test_fixture", encrypted: true });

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
    firstName: plainText(),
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

async function truncate(tables: string): Promise<void> {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE kumiko_events, ${tables} RESTART IDENTITY CASCADE`),
  );
}

beforeEach(async () => {
  await truncate("read_es_exec_users");
});

async function query<TRow>(sql: string): Promise<TRow[]> {
  return (await asRawClient(testDb.db).unsafe(sql)) as TRow[];
}

async function latestPayload<TPayload>(type: string): Promise<TPayload | undefined> {
  const rows = await query<{ payload: TPayload }>(
    `SELECT payload FROM kumiko_events WHERE type = '${type}' ORDER BY id DESC LIMIT 1`,
  );
  return rows[0]?.payload;
}

function unwrap<T>(result: { isSuccess: true; data: T } | { isSuccess: false }): T {
  if (!result.isSuccess) throw new Error(`write failed: ${Bun.inspect(result)}`);
  return result.data;
}

describe("event-store-executor", () => {
  const crud = createEventStoreExecutor(table, entity, { entityName: "esExecUser" });
  const createUser = async (email: string) => unwrap(await crud.create({ email }, adminUser, tdb));

  test("create appends event v1 + inserts projection row", async () => {
    const created = unwrap(
      await crud.create({ email: "test@test.de", firstName: "Test" }, adminUser, tdb),
    );
    expect(created.isNew).toBe(true);
    expect(typeof created.id).toBe("string");
    expect(created.data["email"]).toBe("test@test.de");
    expect(created.data["tenantId"]).toBe(testTenantId(1));
    expect(created.data["version"]).toBe(1);
  });

  test("update increments version + appends event", async () => {
    const { id } = await createUser("u@test.de");

    const updated = unwrap(
      await crud.update({ id, version: 1, changes: { firstName: "Updated" } }, adminUser, tdb),
    );

    expect(updated.data["version"]).toBe(2);
    expect(updated.data["firstName"]).toBe("Updated");
  });

  test("stale version → version_conflict", async () => {
    const { id } = await createUser("v@test.de");

    await crud.update({ id, version: 1, changes: { firstName: "First" } }, adminUser, tdb);
    const stale = await crud.update(
      { id, version: 1, changes: { firstName: "Stale" } },
      adminUser,
      tdb,
    );

    expect(stale.isSuccess).toBe(false);
    if (stale.isSuccess) return;
    expect(stale.error.code).toBe("version_conflict");
  });

  test("delete soft-deletes + appends event", async () => {
    const { id } = await createUser("d@test.de");

    unwrap(await crud.delete({ id }, adminUser, tdb));

    expect(await crud.detail({ id }, adminUser, tdb)).toBeNull();
  });

  test("list hides soft-deleted rows; includeDeleted returns them (trash query)", async () => {
    const { id } = await createUser("trash@test.de");
    await crud.delete({ id }, adminUser, tdb);

    const live = await crud.list({}, adminUser, tdb);
    expect(live.rows.find((r) => r["id"] === id)).toBeUndefined();

    const trash = await crud.list({}, adminUser, tdb, { includeDeleted: true });
    const row = trash.rows.find((r) => r["id"] === id);
    expect(row).toBeDefined();
    expect(row?.["isDeleted"]).toBe(true);
  });
});

// Sensitive fields must be ciphertext at rest (boot validates sensitive ⇒ pii | encrypted). The
// event log carries the table ciphertext, so replay reproduces the row byte-identically; the
// caller-facing event echo strips the field entirely.
const SENSITIVE_TEST_KEY = Buffer.from("s3nS!t1vE.kP9xQ2@wN!vL$hR5yT8eU0").toString("base64");
const secretText = () =>
  createTextField({ personal: false, reason: "test_fixture", sensitive: true, encrypted: true });
const sensitiveEntity = createEntity({
  name: "esExecSensitive",
  table: "read_es_exec_sensitive",
  fields: { email: requiredEmail(), passwordHash: secretText(), apiToken: secretText() },
  softDelete: true,
});
const sensitiveTable = buildEntityTable(sensitiveEntity);

type SecretPayload = { email?: string; passwordHash?: string; apiToken?: string };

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
    await truncate("read_es_exec_sensitive");
  });

  async function lastEvent<TPayload = Record<string, unknown>>(): Promise<{
    type: string;
    payload: TPayload;
  }> {
    const rows = await query<{ type: string; payload: unknown }>(
      `SELECT type, payload FROM kumiko_events ORDER BY id DESC LIMIT 1`,
    );
    const row = rows[0];
    if (!row) throw new Error("no events in store");
    return {
      type: row["type"],
      payload: (typeof row["payload"] === "string"
        ? JSON.parse(row["payload"])
        : row["payload"]) as TPayload,
    };
  }

  const createSecret = async (email: string, passwordHash: string, apiToken: string) =>
    unwrap(await crud.create({ email, passwordHash, apiToken }, adminUser, tdb));

  test("create event payload carries sensitive fields as table ciphertext; echo strips them", async () => {
    const created = await createSecret("s@test.de", "pw-hash-123", "tok-abc");
    // Caller-facing row: plaintext preserved.
    expect(created.data["passwordHash"]).toBe("pw-hash-123");
    expect(created.data["apiToken"]).toBe("tok-abc");

    const event = await lastEvent();
    expect(event.type).toBe("esExecSensitive.created");
    expect(event.payload["email"]).toBe("s@test.de");
    expect(event.payload["passwordHash"]).toBeDefined();
    expect(event.payload["passwordHash"]).not.toBe("pw-hash-123");
    const rawRows = await query<{ password_hash: string }>(
      `SELECT password_hash FROM read_es_exec_sensitive WHERE email = 's@test.de' LIMIT 1`,
    );
    expect(event.payload["passwordHash"]).toBe(rawRows[0]!.password_hash);

    if (!created.event) throw new Error("no event echo");
    expect(created.event.payload["passwordHash"]).toBeUndefined();
    expect(created.event.payload["apiToken"]).toBeUndefined();
  });

  test("update event carries ciphertext in changes; previous holds changed plain keys but no sensitive one", async () => {
    const { id } = await createSecret("u@test.de", "old-hash", "old-tok");

    const updated = unwrap(
      await crud.update(
        { id, version: 1, changes: { passwordHash: "new-hash", email: "u2@test.de" } },
        adminUser,
        tdb,
      ),
    );

    const event = await lastEvent<{ changes: SecretPayload; previous: SecretPayload }>();
    expect(event.type).toBe("esExecSensitive.updated");
    expect(event.payload.changes.email).toBe("u2@test.de");
    expect(event.payload.changes.passwordHash).toBeDefined();
    expect(event.payload.changes.passwordHash).not.toBe("new-hash");
    // Previous holds the old value of the changed plain key only; the replaced secret is gone.
    expect(event.payload.previous.email).toBe("u@test.de");
    expect(event.payload.previous).not.toHaveProperty("passwordHash");
    expect(event.payload.previous).not.toHaveProperty("apiToken");

    if (!updated.event) throw new Error("no event echo");
    const echoPayload = updated.event.payload as {
      changes: Record<string, unknown>;
      previous: Record<string, unknown>;
    };
    expect(echoPayload.changes["passwordHash"]).toBeUndefined();
    expect(echoPayload.previous["passwordHash"]).toBeUndefined();
    expect(echoPayload.previous["apiToken"]).toBeUndefined();
  });

  test("update leaves an unchanged long text out of the stored previous", async () => {
    const longText = "long-unchanged-text ".repeat(200);
    const { id } = unwrap(
      await userCrud.create({ email: "long@test.de", firstName: longText }, adminUser, tdb),
    );

    const updated = unwrap(
      await userCrud.update(
        { id, version: 1, changes: { email: "long2@test.de" } },
        adminUser,
        tdb,
      ),
    );

    const event = await lastEvent<{ previous: Record<string, unknown> }>();
    expect(event.type).toBe("esExecUser.updated");
    expect(event.payload.previous).toEqual({ email: "long@test.de" });
    expect(updated.previous["firstName"]).toBe(longText);
  });

  test("update stores the old value of a moved key in previous so a projection can undo it", async () => {
    const { id } = unwrap(
      await userCrud.create({ email: "move@test.de", firstName: "old-parent" }, adminUser, tdb),
    );

    unwrap(
      await userCrud.update(
        { id, version: 1, changes: { firstName: "new-parent" } },
        adminUser,
        tdb,
      ),
    );

    const event = await lastEvent<{
      changes: Record<string, unknown>;
      previous: Record<string, unknown>;
    }>();
    expect(event.payload.changes).toEqual({ firstName: "new-parent" });
    expect(event.payload.previous).toEqual({ firstName: "old-parent" });
  });

  test("delete event keeps plaintext columns and drops sensitive ones from previous", async () => {
    const { id } = await createSecret("d@test.de", "pw", "tk");

    await crud.delete({ id }, adminUser, tdb);

    const event = await lastEvent<{ previous: SecretPayload }>();
    expect(event.type).toBe("esExecSensitive.deleted");
    expect(event.payload.previous.email).toBe("d@test.de");
    expect(event.payload.previous).not.toHaveProperty("passwordHash");
    expect(event.payload.previous).not.toHaveProperty("apiToken");
    expect(event.payload.previous).toMatchObject({ id });
  });

  test("restore event keeps the row in previous but drops sensitive fields", async () => {
    const { id } = await createSecret("r@test.de", "pw", "tk");
    await crud.delete({ id }, adminUser, tdb);

    await crud.restore({ id }, adminUser, tdb);

    const event = await lastEvent<{ previous: SecretPayload }>();
    expect(event.type).toBe("esExecSensitive.restored");
    expect(event.payload.previous.email).toBe("r@test.de");
    expect(event.payload.previous).not.toHaveProperty("passwordHash");
    expect(event.payload.previous).not.toHaveProperty("apiToken");
  });
});

describe("event-store-executor — detail and list read one consistent row", () => {
  const crud = createEventStoreExecutor(table, entity, { entityName: "esExecUser" });

  // A TenantDb that runs `hook.next` once, right after its next SQL statement.
  function hookedTenantDb() {
    const hook: { next?: () => Promise<void> } = {};
    const db = new Proxy(testDb.db, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        if (prop !== "unsafe") return value.bind(target);
        return async (...args: unknown[]) => {
          const result = await value.apply(target, args);
          const next = hook.next;
          hook.next = undefined;
          if (next) await next();
          return result;
        };
      },
    });
    return { hook, tdbA: createTenantDb({ db, tenantId: adminUser.tenantId }) };
  }

  const createRaced = async (email: string) =>
    unwrap(await crud.create({ email, firstName: "orig" }, adminUser, tdb)).id;
  const updateAsB = async (id: EntityId) =>
    unwrap(await crud.update({ id, version: 1, changes: { firstName: "B" } }, adminUser, tdb));

  // A's detail() reads row and stream version; B commits an update in between the two reads of the
  // old implementation. (old row, new version) would let A pass the optimistic lock and drop B.
  test("concurrent update during detail(): A's update on detail.version conflicts, B's write survives", async () => {
    const id = await createRaced("race@test.de");
    const { hook, tdbA } = hookedTenantDb();

    hook.next = async () => {
      expect((await updateAsB(id)).data["version"]).toBe(2);
    };
    const detailA = await crud.detail({ id }, adminUser, tdbA);
    expect(hook.next).toBeUndefined();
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
    const id = await createRaced("list-race@test.de");
    const { hook, tdbA } = hookedTenantDb();

    hook.next = async () => {
      await updateAsB(id);
    };
    const listed = await crud.list({ limit: 10 }, adminUser, tdbA);

    expect(hook.next).toBeUndefined();
    expect(listed.rows.map((r) => [r["firstName"], r["version"]])).toEqual([["orig", 1]]);
  });
});

const ENCRYPTION_TEST_KEY = Buffer.from("a]bJm#kP9xQ2@wN!vL$hR5yT8eU0iO3f").toString("base64");
const encryptedEntity = createEntity({
  name: "esExecEncrypted",
  table: "read_es_exec_encrypted",
  fields: { email: requiredEmail(), secretNote: encryptedText() },
});
const encryptedTable = buildEntityTable(encryptedEntity);

const encryptedSoftDeleteEntity = createEntity({
  name: "esExecEncSoft",
  table: "read_es_exec_enc_soft",
  fields: { email: requiredEmail(), secretNote: encryptedText() },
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
    await truncate("read_es_exec_encrypted, read_es_exec_enc_soft");
  });

  const createNote = async (email: string, secretNote: string) =>
    unwrap(await crud.create({ email, secretNote }, adminUser, tdb));

  async function storedNote(email: string): Promise<string | undefined> {
    const rows = await query<{ secret_note: string }>(
      `SELECT secret_note FROM read_es_exec_encrypted WHERE email = '${email}' LIMIT 1`,
    );
    return rows[0]?.secret_note;
  }

  test("stores ciphertext in DB and returns plaintext on read", async () => {
    const plaintext = "super-secret-note";
    const created = await createNote("enc@test.de", plaintext);
    expect(created.data["secretNote"]).toBe(plaintext);

    const raw = await storedNote("enc@test.de");
    expect(raw).toBeDefined();
    expect(raw).not.toBe(plaintext);

    const detail = await crud.detail({ id: created.id }, adminUser, tdb);
    expect(detail?.["secretNote"]).toBe(plaintext);
  });

  test("update encrypts changed encrypted field", async () => {
    const { id } = await createNote("upd-enc@test.de", "old-note");

    const updated = unwrap(
      await crud.update({ id, version: 1, changes: { secretNote: "new-note" } }, adminUser, tdb),
    );

    expect(updated.data["secretNote"]).toBe("new-note");
  });

  test("update WITHOUT skipUnchanged still re-encrypts a resubmitted-but-unchanged encrypted field (KEK-rotation/backfill contract)", async () => {
    // Regression guard: auth-mfa's KEK-rotation job (reencrypt.job.ts) and the user-data-rights
    // backfill resubmit the CURRENT value on purpose to land a real event and a fresh ciphertext.
    // A blanket value-diff here would silently break both.
    const { id } = await createNote("force-enc@test.de", "same-note");
    const before = await storedNote("force-enc@test.de");

    unwrap(
      await crud.update({ id, version: 1, changes: { secretNote: "same-note" } }, adminUser, tdb),
    );

    // Fresh AEAD nonce per encrypt call: byte-identical would mean the write was skipped.
    const after = await storedNote("force-enc@test.de");
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
  });

  test("update with skipUnchanged: true omits a resubmitted-but-unchanged encrypted field — no phantom re-encrypt", async () => {
    const { id } = await createNote("noop-enc@test.de", "same-note");
    const before = await storedNote("noop-enc@test.de");

    unwrap(
      await crud.update(
        { id, version: 1, changes: { secretNote: "same-note", email: "noop-enc-2@test.de" } },
        adminUser,
        tdb,
        { skipUnchanged: true },
      ),
    );

    // Byte-identical ciphertext proves the column was never touched by this update.
    expect(await storedNote("noop-enc-2@test.de")).toBe(before);

    const payload = await latestPayload<{ changes?: Record<string, unknown> }>(
      "esExecEncrypted.updated",
    );
    expect(payload?.changes).not.toHaveProperty("secretNote");
  });

  test("update's persisted event carries ciphertext (not plaintext) for a changed encrypted field in `previous`", async () => {
    // Regression: `previous` came from loadById(), which decrypts, and would have put the
    // plaintext into the immutable kumiko_events log although the row holds ciphertext.
    const { id } = await createNote("prev-enc@test.de", "old-plaintext-note");

    unwrap(
      await crud.update(
        { id, version: 1, changes: { secretNote: "new-plaintext-note" } },
        adminUser,
        tdb,
      ),
    );

    const payload = await latestPayload<{ previous?: { secretNote?: string } }>(
      "esExecEncrypted.updated",
    );
    const storedPrevious = payload?.previous?.secretNote;
    expect(storedPrevious).toBeDefined();
    expect(storedPrevious).not.toBe("old-plaintext-note");
  });

  test("update of an unrelated field leaves the encrypted field out of previous", async () => {
    const { id } = await createNote("prev-unrelated@test.de", "kept-note");

    unwrap(
      await crud.update(
        { id, version: 1, changes: { email: "prev-unrelated-2@test.de" } },
        adminUser,
        tdb,
      ),
    );

    const payload = await latestPayload<{ previous?: Record<string, unknown> }>(
      "esExecEncrypted.updated",
    );
    expect(payload?.previous).not.toHaveProperty("secretNote");
  });

  test("delete's persisted event leaves an encrypted field out of `previous`", async () => {
    const { id } = await createNote("del-enc@test.de", "delete-plaintext-note");

    unwrap(await crud.delete({ id }, adminUser, tdb));

    const payload = await latestPayload<{ previous?: Record<string, unknown> }>(
      "esExecEncrypted.deleted",
    );
    expect(payload?.previous).toBeDefined();
    expect(payload?.previous?.["email"]).toBe("del-enc@test.de");
    expect(payload?.previous).not.toHaveProperty("secretNote");
    expect(JSON.stringify(payload)).not.toContain("delete-plaintext-note");
  });

  test("restore returns plaintext (data + previous) for an encrypted field, not ciphertext (725/2)", async () => {
    // Regression: restore() returned ciphertext rows without decryptForRead.
    const { id } = unwrap(
      await softDeleteCrud.create(
        { email: "restore-enc@test.de", secretNote: "restore-plaintext-note" },
        adminUser,
        tdb,
      ),
    );
    unwrap(await softDeleteCrud.delete({ id }, adminUser, tdb));

    const restored = unwrap(await softDeleteCrud.restore({ id }, adminUser, tdb));

    expect(restored.data["secretNote"]).toBe("restore-plaintext-note");
    expect(restored.previous?.["secretNote"]).toBe("restore-plaintext-note");
  });

  // list decrypted BEFORE the snake→camel coercion, so multi-word encrypted/pii fields
  // (secret_note vs secretNote) came back as raw ciphertext.
  test("list() returns plaintext for camelCase encrypted fields", async () => {
    const { id } = await createNote("list-enc@test.de", "list-plaintext-note");

    const list = await crud.list({}, adminUser, tdb);
    const listed = list.rows.find((r) => r["id"] === id);
    expect(listed?.["secretNote"]).toBe("list-plaintext-note");
  });
});

// PII subject encryption (crypto-shredding): pii/userOwned/tenantOwned fields are encrypted with
// the erase subject's DEK in event payload AND projection row (live == rebuild); erasing the key
// renders every value as the [[erased]] sentinel without touching the immutable log.
const piiEntity = createEntity({
  name: "esExecPii",
  table: "read_es_exec_pii",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "none" }),
    note: createTextField({ personal: { of: "authorId", whenAbsent: "tenant" }, find: "none" }),
    authorId: plainText(),
    plain: plainText(),
  },
});
const piiTable = buildEntityTable(piiEntity);

describe("event-store-executor — pii subject encryption", () => {
  const kms = new InMemoryKmsAdapter();
  const crud = createEventStoreExecutor(piiTable, piiEntity, { entityName: "esExecPii", kms });

  beforeAll(async () => {
    await unsafeCreateEntityTable(testDb.db, piiEntity, "esExecPii");
  });

  beforeEach(async () => {
    await truncate("read_es_exec_pii");
  });

  const createPii = async (email: string) => unwrap(await crud.create({ email }, adminUser, tdb));
  const storedRow = async (columns: string) => {
    const rows = await query<Record<string, string>>(
      `SELECT ${columns} FROM read_es_exec_pii LIMIT 1`,
    );
    return rows[0]!;
  };
  const createdPayload = () => latestPayload<{ email?: string }>("esExecPii.created");

  test("create: projection row + event payload are ciphertext, API reads plaintext", async () => {
    const created = unwrap(
      await crud.create({ email: "pii@test.de", plain: "visible" }, adminUser, tdb),
    );
    expect(created.data["email"]).toBe("pii@test.de");

    const raw = await storedRow("email, plain");
    expect(raw["email"]).toStartWith(`${PII_CIPHERTEXT_PREFIX}user:${created.id}:`);
    expect(raw["plain"]).toBe("visible");

    expect((await createdPayload())?.email).toStartWith(PII_CIPHERTEXT_PREFIX);

    const detail = await crud.detail({ id: created.id }, adminUser, tdb);
    expect(detail?.["email"]).toBe("pii@test.de");
    const list = await crud.list({}, adminUser, tdb);
    expect(list.rows[0]?.["email"]).toBe("pii@test.de");
  });

  test("userOwned update without ownerField in changes resolves via the merged row", async () => {
    const { id } = unwrap(
      await crud.create(
        { email: "owner@test.de", note: "v1", authorId: TestUsers.admin.id },
        adminUser,
        tdb,
      ),
    );

    const updated = unwrap(
      await crud.update({ id, version: 1, changes: { note: "v2" } }, adminUser, tdb),
    );

    expect(updated.data["note"]).toBe("v2");
    const raw = await storedRow("note");
    expect(raw["note"]).toStartWith(`${PII_CIPHERTEXT_PREFIX}user:${TestUsers.admin.id}:`);
  });

  test("eraseKey: detail renders the sentinel, stored events stay byte-identical", async () => {
    const { id } = await createPii("forget@test.de");
    const before = await createdPayload();

    await kms.eraseKey({ kind: "user", userId: String(id) });

    const detail = await crud.detail({ id }, adminUser, tdb);
    expect(detail?.["email"]).toBe(PII_ERASED_SENTINEL);
    expect((await createdPayload())?.email).toBe(before!.email!);
  });

  test("rebuild after erase resurrects no plaintext (replay writes ciphertext, reads render sentinel)", async () => {
    const created = await createPii("rebuild@test.de");
    await kms.eraseKey({ kind: "user", userId: String(created.id) });

    // Same path as rebuildProjection: applyEntityEvent on the PERSISTED event. The response echo
    // carries the plaintext payload and must not be used as a replay source.
    const responseEvent = created.event as { payload: Record<string, unknown> } | undefined;
    expect(responseEvent?.payload["email"]).toBe("rebuild@test.de");
    await query(`TRUNCATE read_es_exec_pii RESTART IDENTITY CASCADE`);
    const [storedEvent] = await loadEventsAfterVersion(
      testDb.db,
      String(created.id),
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

    const raw = await storedRow("email");
    expect(raw["email"]).toStartWith(PII_CIPHERTEXT_PREFIX);
    expect(raw["email"]).not.toContain("rebuild@test.de");

    const detail = await crud.detail({ id: created.id }, adminUser, tdb);
    expect(detail?.["email"]).toBe(PII_ERASED_SENTINEL);
  });

  test("without a kms adapter the engine is off: plaintext row", async () => {
    const plainCrud = createEventStoreExecutor(piiTable, piiEntity, { entityName: "esExecPii" });

    unwrap(await plainCrud.create({ email: "off@test.de" }, adminUser, tdb));

    expect((await storedRow("email"))["email"]).toBe("off@test.de");
  });
});

const piiSoftEntity = createEntity({
  name: "esExecPiiSoft",
  table: "read_es_exec_pii_soft",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "none" }),
    secretNote: encryptedText(),
    ownerId: plainText(),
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
  const options = { entityName: "esExecPiiSoft", encryption };
  const plainCrud = createEventStoreExecutor(piiSoftTable, piiSoftEntity, options);
  const kmsCrud = createEventStoreExecutor(piiSoftTable, piiSoftEntity, { ...options, kms });
  const readContext = buildExecutorContext(piiSoftTable, piiSoftEntity, { ...options, kms });

  beforeAll(async () => {
    resetEntityFieldEncryptionCacheForTests();
    await unsafeCreateEntityTable(testDb.db, piiSoftEntity, "esExecPiiSoft");
  });

  beforeEach(async () => {
    await truncate("read_es_exec_pii_soft");
  });

  const allSecrets = (prefix: string) => ({
    email: `${prefix}@test.de`,
    secretNote: `${prefix}-note`,
    ownerId: adminUser.id,
    ownerSecret: `${prefix}-owner-secret`,
  });

  async function createRow(crud: typeof kmsCrud, fields: Record<string, unknown>) {
    return unwrap(await crud.create(fields, adminUser, tdb)).id;
  }

  async function createDeletedRow(crud: typeof kmsCrud, fields: Record<string, unknown>) {
    const id = await createRow(crud, fields);
    unwrap(await crud.delete({ id }, adminUser, tdb));
    return id;
  }

  async function loadStoredRestoredPrevious(): Promise<Record<string, unknown>> {
    const payload = await latestPayload<{ previous: Record<string, unknown> }>(
      "esExecPiiSoft.restored",
    );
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
    const id = await createDeletedRow(plainCrud, allSecrets("prekms"));

    const restored = unwrap(await kmsCrud.restore({ id }, adminUser, tdb));
    expect(restored.data["email"]).toBe("prekms@test.de");
    expect(restored.previous?.["email"]).toBe("prekms@test.de");
    expect(restored.previous?.["secretNote"]).toBe("prekms-note");

    const storedPrevious = await loadStoredRestoredPrevious();
    expect(String(storedPrevious["email"])).toStartWith(PII_CIPHERTEXT_PREFIX);
    expect(String(storedPrevious["ownerSecret"])).toStartWith(PII_CIPHERTEXT_PREFIX);

    const decrypted = await readContext.decryptForRead(storedPrevious);
    expect(decrypted["email"]).toBe("prekms@test.de");
    expect(decrypted["secretNote"]).toBe("prekms-note");
    expect(decrypted["ownerSecret"]).toBe("prekms-owner-secret");
  });

  test("KMS row: restored previous decrypts back without double-wrapping", async () => {
    const id = await createDeletedRow(kmsCrud, allSecrets("kms"));
    unwrap(await kmsCrud.restore({ id }, adminUser, tdb));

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
    const rows = await query<{ is_deleted: boolean }>(
      `SELECT is_deleted FROM read_es_exec_pii_soft WHERE id = '${id}'`,
    );
    expect(rows[0]?.is_deleted).toBe(true);
    const restoredEvents = await query<{ id: unknown }>(
      `SELECT id FROM kumiko_events WHERE type = 'esExecPiiSoft.restored' AND aggregate_id = '${id}'`,
    );
    expect(restoredEvents).toHaveLength(0);
  }

  async function eraseSubjectKey(id: EntityId, keyState: KeyState): Promise<void> {
    const subject = { kind: "user", userId: String(id) } as const;
    if (keyState === "existing-key") await kms.createKey(subject);
    await kms.eraseKey(subject);
  }

  const preKmsFields = { email: "prekms@test.de", ownerId: adminUser.id };
  const kmsFields = { email: "kms@test.de", ownerId: adminUser.id };

  test.each(KEY_STATES)(
    "erased subject key (%s): restore of a pre-KMS plaintext row fails with subject-erased and stores nothing",
    async (keyState) => {
      const id = await createDeletedRow(plainCrud, preKmsFields);
      await eraseSubjectKey(id, keyState);

      await expectRestoreRefusedAndNothingStored(id);
    },
  );

  test("erased subject: restore of a KMS row succeeds and stores the sentinel in previous", async () => {
    const id = await createDeletedRow(kmsCrud, kmsFields);
    await kms.eraseKey({ kind: "user", userId: String(id) });

    const restored = await kmsCrud.restore({ id }, adminUser, tdb);

    expect(restored.isSuccess).toBe(true);
    const storedPrevious = await loadStoredRestoredPrevious();
    expect(storedPrevious["email"]).toBe(PII_ERASED_SENTINEL);
  });

  async function createPreKmsRowWithErasedSubject(keyState: KeyState): Promise<EntityId> {
    const id = await createRow(plainCrud, preKmsFields);
    await eraseSubjectKey(id, keyState);
    return id;
  }

  async function loadStoredPrevious(type: string, id: EntityId): Promise<Record<string, unknown>> {
    const rows = await query<{ payload: { previous: Record<string, unknown> } }>(
      `SELECT payload FROM kumiko_events WHERE type = '${type}' AND aggregate_id = '${id}' ORDER BY id DESC LIMIT 1`,
    );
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
      const rows = await query<{ payload: { changes: Record<string, unknown> } }>(
        `SELECT payload FROM kumiko_events WHERE type = 'esExecPiiSoft.updated' AND aggregate_id = '${id}'`,
      );
      expect(String(rows[0]?.payload.changes["ownerSecret"])).toStartWith(PII_CIPHERTEXT_PREFIX);
    },
  );

  test.each(KEY_STATES)(
    "erased subject (%s): forget succeeds on a pre-KMS plaintext row, removes it and stores no personal field",
    async (keyState) => {
      const id = await createPreKmsRowWithErasedSubject(keyState);

      const forgotten = await kmsCrud.forget({ id }, adminUser, tdb);

      expect(forgotten.isSuccess).toBe(true);
      const rows = await query(`SELECT id FROM read_es_exec_pii_soft WHERE id = '${id}'`);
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
    const id = await createRow(kmsCrud, allSecrets("forget-kms"));

    unwrap(await kmsCrud.forget({ id }, adminUser, tdb));

    const previous = await loadStoredPrevious("esExecPiiSoft.forgotten", id);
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
