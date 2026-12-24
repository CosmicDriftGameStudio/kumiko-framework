// runPiiEventBackfill: an annotation added AFTER events were stored gets those
// events re-encrypted on boot, once per annotation state (fingerprint), with
// cheap catch-up passes afterwards.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
  storedEvents,
  testDatabaseUrl,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { resetBlindIndexKeyForTests } from "../../crypto/blind-index.ts";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  decryptPiiFieldValues,
  decryptPiiValueForSubject,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  type SubjectId,
} from "../../crypto/index.ts";
import { resetPiiSubjectKmsForTests } from "../../crypto/pii-field-encryption.ts";
import { createDbConnection } from "../../db/connection.ts";
import { table as pgTable, text as pgText, uuid as pgUuid } from "../../db/dialect.ts";
import { asRawClient } from "../../db/query.ts";
import {
  createEntity,
  createJsonbField,
  createRegistry,
  createTextField,
  defineFeature,
  type Registry,
} from "../../engine/index.ts";
import { append, backfillEventPiiEncryption, loadAggregate } from "../../event-store/index.ts";
import { loadLatestSnapshot, saveSnapshot } from "../../event-store/snapshot.ts";
import { getConsumerState } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { createPendingRebuildsTable, listPendingRebuildRows } from "../pending-rebuilds.ts";
import {
  type PiiEventBackfillOptions,
  piiAnnotationEntries,
  runPiiEventBackfill,
} from "../pii-event-backfill.ts";

const CONTACT_TABLE = "read_pii_backfill_contacts";
const MSP_TABLE = "read_pii_backfill_contact_phones";
const MSP_NAME = "crm:projection:contact-phones";
const KMS_CTX = { requestId: "pii-event-backfill-test" };
const access = { roles: ["Admin"] };
const { admin } = TestUsers;

const contactPhonesTable = pgTable(MSP_TABLE, {
  id: pgUuid("id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
  phone: pgText("phone"),
});

let failMspApply = false;

function crmFeature(phone: EntityDefinition["fields"][string]) {
  const contactEntity = createEntity({
    name: "contact",
    table: CONTACT_TABLE,
    fields: { email: createTextField({ required: true, personal: "self", find: "exact" }), phone },
  });
  return defineFeature("crm", (r) => {
    r.crud(contactEntity, { write: { access }, read: { access } });
    r.multiStreamProjection({
      name: "contact-phones",
      table: contactPhonesTable,
      apply: {
        // Receives the raw event payload, so this table holds whatever the event held.
        "contact.created": async (event, tx) => {
          if (failMspApply) throw new Error("msp apply failure (test)");
          const payload = event.payload as { phone?: string };
          await asRawClient(tx).unsafe(
            `INSERT INTO "${MSP_TABLE}" (id, tenant_id, phone) VALUES ($1::uuid, $2::uuid, $3)
             ON CONFLICT (id) DO UPDATE SET phone = EXCLUDED.phone`,
            [event.aggregateId, event.tenantId, payload.phone ?? null],
          );
        },
      },
    });
  });
}

const draftEntity = createEntity({
  name: "draft",
  table: "read_pii_backfill_drafts",
  fields: {
    ownerId: createTextField({ personal: "ref", required: true }),
    blob: createJsonbField({ personal: { of: "ownerId" } }),
  },
});
const draftFeature = defineFeature("drafts", (r) => {
  r.crud(draftEntity, { write: { access }, read: { access } });
});

/** The app before "phone" was declared personal; the stack runs the version after it. */
const registryBeforePhone = createRegistry([
  crmFeature(createTextField({ personal: false, reason: "test_fixture" })),
]);
const annotatedCrm = crmFeature(createTextField({ personal: "self", find: "none" }));

// Throws a plain error (not KeyErasedError) once `failAfterKeys` DEKs exist,
// i.e. an outage of the key store rather than a forgotten subject.
class FlakyKmsAdapter extends InMemoryKmsAdapter {
  failAfterKeys = Number.POSITIVE_INFINITY;
  private createdKeys = 0;

  override async createKey(subject: SubjectId): Promise<void> {
    if (this.createdKeys >= this.failAfterKeys) throw new Error("kms outage");
    await super.createKey(subject);
    this.createdKeys++;
  }
}

// Each parallel backfill holds a lock connection while it works on another one, and here the
// simulated replicas share one pool.
const stack = setupTestStackForSuite(() => ({
  features: [annotatedCrm, draftFeature],
  dbPoolMax: 10,
}));
emptyStackBeforeEachTest(stack);

let kms: FlakyKmsAdapter;

function armKms(): void {
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  configurePiiSubjectKms(kms);
}

function disarmKms(): void {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
}

beforeEach(async () => {
  failMspApply = false;
  kms = new FlakyKmsAdapter();
  disarmKms();
  await asRawClient(stack.db).unsafe(
    `DROP TABLE IF EXISTS "kumiko_pii_backfill_state", "kumiko_pending_rebuilds"`,
  );
});
afterEach(disarmKms);

async function backfill(
  registry: Registry = stack.registry,
  options: PiiEventBackfillOptions = {},
) {
  const result = await runPiiEventBackfill(stack.db, registry, options);
  if (result.status !== "ran") throw new Error(`expected "ran", got skipped (${result.reason})`);
  return result;
}

// Copied into a plain array: the driver's result carries extra properties toMatchObject rejects.
const rowsOf = async (table: string) => [
  ...(await asRawClient(stack.db).unsafe<Record<string, unknown>>(`SELECT * FROM "${table}"`)),
];

const queuedTables = async () =>
  (await listPendingRebuildRows(stack.db)).map(({ tableName }) => tableName);

type Contact = { readonly id: string; readonly email: string; readonly phone: string };

async function createContact(index: number): Promise<Contact> {
  const values = { email: `contact${index}@example.com`, phone: `+49 30 000${index}` };
  const { data } = await stack.http.writeOk<{ data: { id: string } }>(
    "crm:write:contact:create",
    values,
    admin,
  );
  return { id: data.id, ...values };
}

async function createContacts(count: number): Promise<Contact[]> {
  const contacts: Contact[] = [];
  for (let index = 1; index <= count; index++) contacts.push(await createContact(index));
  return contacts;
}

const contactEvents = () => storedEvents(stack.db, { type: "contact.created" });

/** The contacts as their events hold them; throws for a value that is not encrypted. */
async function decryptedContacts(): Promise<Contact[]> {
  const decrypt = (value: unknown, field: string) => {
    if (!isPiiCiphertext(value)) throw new Error(`${field} is stored as plaintext`);
    return decryptPiiValueForSubject(kms, value, KMS_CTX, field);
  };
  return Promise.all(
    (await contactEvents()).map(async ({ aggregateId, payload }) => ({
      id: aggregateId,
      email: await decrypt(payload["email"], "email"),
      phone: await decrypt(payload["phone"], "phone"),
    })),
  );
}

/** Per row, whether every one of `columns` holds ciphertext. */
const encrypted = (rows: readonly Record<string, unknown>[], ...columns: string[]) =>
  rows.map((row) => columns.every((column) => isPiiCiphertext(row[column])));

describe("which events a run encrypts", () => {
  test("late annotation: full run encrypts old events, unchanged annotations stay", async () => {
    const contact = await createContact(1);
    armKms();

    expect((await backfill(registryBeforePhone)).mode).toBe("full");
    const before = (await contactEvents())[0]?.payload;
    expect(isPiiCiphertext(before?.["email"])).toBe(true);
    expect(before?.["phone"]).toBe(contact.phone);

    expect(await backfill()).toMatchObject({ mode: "full", failures: [] });
    expect(await decryptedContacts()).toEqual([contact]);
  });

  test("second run with the same annotations is a catch-up that changes nothing", async () => {
    await createContacts(2);
    armKms();
    await backfill();
    const eventsAfterFirst = await contactEvents();

    expect(await backfill()).toMatchObject({
      mode: "catch-up",
      updatedEvents: 0,
      queuedTables: [],
      rebuild: null,
    });
    expect(await contactEvents()).toEqual(eventsAfterFirst);
  });

  test("catch-up encrypts a plaintext event written later by an old pod", async () => {
    const early = await createContact(1);
    armKms();
    await backfill();

    disarmKms();
    const late = await createContact(2);
    armKms();

    expect(await backfill()).toMatchObject({ mode: "catch-up", updatedEvents: 1 });
    expect(await decryptedContacts()).toEqual([early, late]);
  });

  test("a state completed under the pre-rekey fingerprint runs one more full pass", async () => {
    await createContact(1);
    armKms();
    await backfill();
    const legacyFingerprint = createHash("sha256")
      .update(piiAnnotationEntries(stack.registry).join("\n"))
      .digest("hex");
    await asRawClient(stack.db).unsafe(
      `UPDATE "kumiko_pii_backfill_state" SET "fingerprint" = $1`,
      [legacyFingerprint],
    );

    expect(await backfill()).toMatchObject({ mode: "full", scannedEvents: 1 });
  });

  test("no KMS configured: skipped, events untouched", async () => {
    await createContact(1);
    const before = await contactEvents();

    expect(await runPiiEventBackfill(stack.db, stack.registry)).toEqual({
      status: "skipped",
      reason: "no_kms",
    });
    expect(await contactEvents()).toEqual(before);
  });

  test("KMS outage: failures recorded, run completes, a rerun retries only those ids", async () => {
    const contacts = await createContacts(4);
    const [encryptedContact, , failingContact, lastContact] = contacts;
    if (!encryptedContact || !failingContact || !lastContact) throw new Error("missing contact");
    for (const { id, email, phone } of [encryptedContact, failingContact]) {
      await saveSnapshot(stack.db, {
        aggregateId: id,
        tenantId: admin.tenantId,
        aggregateType: "contact",
        version: 1,
        state: { email, phone },
      });
    }
    const snapshotOf = ({ id }: Contact) => loadLatestSnapshot(stack.db, id, admin.tenantId);
    const backfillState = () =>
      asRawClient(stack.db).unsafe(
        `SELECT "cursor_event_id"::text AS "cursor", "completed_at" IS NOT NULL AS "completed",
                "failed_event_ids"::text[] AS "failedEventIds"
           FROM "kumiko_pii_backfill_state"`,
      );
    armKms();
    kms.failAfterKeys = 2;

    const failed = await backfill();

    const failedEventIds = failed.failures.map(({ eventId }) => eventId);
    expect(failedEventIds.length).toBeGreaterThan(0);
    expect(failed.updatedEvents).toBe(2);
    const payloads = (await contactEvents()).map(({ payload }) => payload);
    expect(encrypted(payloads, "email")).toEqual([true, true, false, false]);
    expect(await snapshotOf(encryptedContact)).toBeNull();
    expect(await snapshotOf(failingContact)).toMatchObject({ version: 1 });
    const [lastEvent] = await loadAggregate(stack.db, lastContact.id, admin.tenantId);
    const cursor = String(lastEvent?.id);
    expect(await backfillState()).toEqual([{ cursor, completed: true, failedEventIds }]);

    const stillFailing = await backfill();
    expect(stillFailing.mode).toBe("catch-up");
    expect(stillFailing.failures.map(({ eventId }) => eventId)).toEqual(failedEventIds);
    expect(await backfillState()).toEqual([{ cursor, completed: true, failedEventIds }]);

    kms.failAfterKeys = Number.POSITIVE_INFINITY;
    expect(await backfill()).toMatchObject({
      failures: [],
      updatedEvents: failedEventIds.length,
    });
    expect(await decryptedContacts()).toEqual(contacts);
    expect(await backfillState()).toEqual([{ cursor, completed: true, failedEventIds: [] }]);
  });
});

// Legacy events carry a jsonb personal field as plaintext (written before the annotation or
// before a KMS existed); the backfill serializes and encrypts it under the owner's key.
describe("a jsonb personal field", () => {
  const ownerId = "11111111-1111-4111-8111-111111111111";
  const NAME = "Zebulon Quaxford";
  const BLOB = { values: { name: NAME }, stepIndex: 2 };

  const createDraft = async () => {
    const { data } = await stack.http.writeOk<{ data: { id: string } }>(
      "drafts:write:draft:create",
      { ownerId, blob: BLOB },
      admin,
    );
    return data.id;
  };

  const appendDraftEvent = (
    aggregateId: string,
    expectedVersion: number,
    type: string,
    payload: Record<string, unknown>,
  ) =>
    append(stack.db, {
      aggregateId,
      aggregateType: "draft",
      tenantId: admin.tenantId,
      expectedVersion,
      type,
      payload,
      metadata: { userId: admin.id },
    });

  const storedPayloads = async () =>
    (await storedEvents(stack.db, { aggregateType: "draft" })).map(({ payload }) => payload);

  /** Runs the backfill over plaintext events and returns the payloads it left behind. */
  async function backfilledPayloads(): Promise<Record<string, unknown>[]> {
    expect(JSON.stringify(await storedPayloads())).toContain(NAME);
    armKms();
    expect((await backfill()).failures).toEqual([]);
    const payloads = await storedPayloads();
    expect(JSON.stringify(payloads)).not.toContain(NAME);
    return payloads;
  }

  async function decryptBlob(blob: unknown): Promise<unknown> {
    expect(isPiiCiphertext(blob)).toBe(true);
    return (await decryptPiiFieldValues({ blob }, ["blob"], kms, KMS_CTX))["blob"];
  }

  test("create and update encrypted under the owner key; delete carries no blob", async () => {
    const id = await createDraft();
    const changedBlob = { ...BLOB, stepIndex: 3 };
    await stack.http.writeOk(
      "drafts:write:draft:update",
      { id, version: 1, changes: { blob: changedBlob } },
      admin,
    );
    await stack.http.writeOk("drafts:write:draft:delete", { id }, admin);

    const [created, updated, deleted] = await backfilledPayloads();

    expect(await decryptBlob(created?.["blob"])).toEqual(BLOB);
    const changes = updated?.["changes"] as Record<string, unknown>;
    expect(await decryptBlob(changes["blob"])).toEqual(changedBlob);
    expect(deleted?.["previous"]).toBeObject();
    expect(deleted?.["previous"]).not.toHaveProperty("blob");
  });

  test("a plaintext previous.blob in an old delete event is encrypted too", async () => {
    const id = await createDraft();
    await appendDraftEvent(id, 1, "draft.deleted", { previous: { ownerId, blob: BLOB } });

    const [, deleted] = await backfilledPayloads();

    const previous = deleted?.["previous"] as Record<string, unknown>;
    expect(await decryptBlob(previous["blob"])).toEqual(BLOB);
  });

  // The API refuses scalars for a jsonb field; legacy events could still carry them.
  test("plaintext string and number scalars are encrypted too", async () => {
    for (const blob of [NAME, 4711]) {
      await appendDraftEvent(crypto.randomUUID(), 0, "draft.created", { ownerId, blob });
    }

    const [text, number] = await backfilledPayloads();

    expect(await decryptBlob(text?.["blob"])).toBe(NAME);
    expect(await decryptBlob(number?.["blob"])).toBe(4711);
  });

  test("a second full pass (state dropped) leaves already encrypted events untouched", async () => {
    await createDraft();
    const afterFirst = await backfilledPayloads();

    await asRawClient(stack.db).unsafe(`DROP TABLE "kumiko_pii_backfill_state"`);
    expect((await backfill()).mode).toBe("full");

    const afterSecond = await storedPayloads();
    expect(afterSecond).toEqual(afterFirst);
    expect(await decryptBlob(afterSecond[0]?.["blob"])).toEqual(BLOB);
  });
});

describe("rebuilds of the fed read models", () => {
  const drainDispatcher = () => stack.eventDispatcher?.runOnce();

  test("queued rebuild stores ciphertext and blind index; HTTP read stays plaintext", async () => {
    const contact = await createContact(1);
    expect(await rowsOf(CONTACT_TABLE)).toMatchObject([{ email: contact.email }]);
    armKms();

    const result = await backfill();

    expect([...result.queuedTables].sort()).toEqual([MSP_TABLE, CONTACT_TABLE]);
    expect(result.rebuild?.failed).toEqual([]);
    expect(result.rebuild?.rebuilt).toHaveLength(2);
    const rows = await rowsOf(CONTACT_TABLE);
    expect(encrypted(rows, "email", "phone")).toEqual([true]);
    expect(rows[0]?.["email_bidx"]).toBeString();
    expect(await queuedTables()).toEqual([]);

    const detail = await stack.http.queryOk("crm:query:contact:detail", { id: contact.id }, admin);
    expect(detail).toMatchObject({ email: contact.email, phone: contact.phone });
  });

  test("multi-stream table rebuilt to ciphertext, live consumer keeps going", async () => {
    const first = await createContact(1);
    await drainDispatcher();
    expect(await rowsOf(MSP_TABLE)).toMatchObject([{ phone: first.phone }]);
    armKms();

    const result = await backfill();

    expect(result.queuedTables).toContain(MSP_TABLE);
    expect(result.rebuild?.failed).toEqual([]);
    expect(result.rebuild?.rebuilt.map(({ projection }) => projection)).toContain(MSP_NAME);
    expect(encrypted(await rowsOf(MSP_TABLE), "phone")).toEqual([true]);
    expect(await queuedTables()).toEqual([]);
    expect(await getConsumerState(stack.db, MSP_NAME)).toMatchObject({ status: "idle" });

    const second = await createContact(2);
    await drainDispatcher();
    const rows = await rowsOf(MSP_TABLE);
    expect(rows.map((row) => row["id"]).sort()).toEqual([first.id, second.id].sort());
    expect(encrypted(rows, "phone")).toEqual([true, true]);
  });

  test("failing multi-stream rebuild stays queued, old rows kept, consumer not dead", async () => {
    const contact = await createContact(1);
    await drainDispatcher();
    const cursorBefore = (await getConsumerState(stack.db, MSP_NAME))?.lastProcessedEventId;
    expect(cursorBefore).toBeGreaterThan(0n);
    armKms();
    failMspApply = true;

    const result = await backfill();

    expect(result.rebuild?.failed).toEqual([
      { projection: MSP_NAME, error: expect.stringContaining("msp apply failure") },
    ]);
    expect(await queuedTables()).toEqual([MSP_TABLE]);
    const consumerAfter = await getConsumerState(stack.db, MSP_NAME);
    expect(consumerAfter?.status).toBe("idle");
    expect(consumerAfter?.lastProcessedEventId).toBe(cursorBefore);
    expect(await rowsOf(MSP_TABLE)).toMatchObject([{ phone: contact.phone }]);
  });

  test("each run queues under its own id: a peer's re-queue is not cleared", async () => {
    failMspApply = true;
    const queuedByNextRun = async (index: number) => {
      disarmKms();
      await createContact(index);
      armKms();
      await backfill();
      return listPendingRebuildRows(stack.db);
    };

    const [first] = await queuedByNextRun(1);
    const [second] = await queuedByNextRun(2);

    const queued = {
      tableName: MSP_TABLE,
      migrationId: expect.stringMatching(/^pii-backfill:[0-9a-f]{12}:.+/),
    };
    expect(first).toEqual(queued);
    expect(second).toEqual(queued);
    expect(second?.migrationId).not.toBe(first?.migrationId);
  });

  test("a rebuilding run leaves foreign and unmappable queue rows untouched", async () => {
    await createContact(1);
    armKms();
    await createPendingRebuildsTable(stack.db);
    await asRawClient(stack.db).unsafe(
      `INSERT INTO "kumiko_pending_rebuilds" ("table_name", "migration_id") VALUES
         ('read_schema_apply_table', '0042_schema_apply'),
         ('read_unmounted_pii_table', 'pii-backfill:foreign')`,
    );

    const { rebuild } = await backfill();

    expect(rebuild?.rebuilt).toHaveLength(2);
    expect(rebuild?.skippedTables).toEqual(["read_unmounted_pii_table"]);
    expect((await queuedTables()).sort()).toEqual([
      "read_schema_apply_table",
      "read_unmounted_pii_table",
    ]);
  });
});

describe("runs at the same time", () => {
  test("two parallel runs encrypt every value exactly once", async () => {
    const contacts = await createContacts(5);
    armKms();

    const results = await Promise.all([
      backfill(stack.registry, { batchSize: 2 }),
      backfill(stack.registry, { batchSize: 2 }),
    ]);

    expect(results.flatMap(({ failures }) => failures)).toEqual([]);
    expect(await decryptedContacts()).toEqual(contacts);
    // Both runs rebuild the queued projections outside the advisory lock; the read
    // models must still end up complete and encrypted.
    expect(results.flatMap(({ rebuild }) => rebuild?.failed ?? [])).toEqual([]);
    const allEncrypted = [true, true, true, true, true];
    expect(encrypted(await rowsOf(CONTACT_TABLE), "email", "phone")).toEqual(allEncrypted);
    expect(encrypted(await rowsOf(MSP_TABLE), "phone")).toEqual(allEncrypted);
    expect(await queuedTables()).toEqual([]);
  });

  // The operator CLI (kumiko ops backfill-pii) takes no advisory lock: running it while
  // a pod's boot backfill is active must still leave every value encrypted exactly once.
  test("CLI and boot backfill at once encrypt every value exactly once", async () => {
    const contacts = await createContacts(12);
    armKms();
    const cliBackfill = (batchSize: number) =>
      backfillEventPiiEncryption(stack.db, stack.registry, {
        batchSize,
        resolveOwnerFromProjection: true,
        rekeyTenantKeyedOwnerFields: true,
      });

    const [bootRun] = await Promise.all([
      backfill(stack.registry, { batchSize: 2 }),
      cliBackfill(3),
      cliBackfill(5),
    ]);

    expect(bootRun.failures).toEqual([]);
    expect(await decryptedContacts()).toEqual(contacts);
  });

  // Replicas boot at the same time on the first deploy that ships the state table:
  // every replica must finish its run instead of crashing on half-created infra.
  test("concurrent first boots without a state table all complete", async () => {
    const contacts = await createContacts(3);
    armKms();
    // Event triggers need a superuser; the stack's pool runs as the enforcing application role.
    const [database] = await asRawClient(stack.db).unsafe<{ name: string }>(
      "SELECT current_database() AS name",
    );
    const superuser = createDbConnection({
      url: testDatabaseUrl().replace(/\/[^/]+$/, `/${database?.name}`),
      maxConnections: 1,
    });
    const raw = asRawClient(superuser.db);
    // A loaded CI database runs DDL slower than a laptop; this event trigger stretches the
    // ALTER TABLE ... ADD COLUMN of the state table, so the window between a peer's CREATE and
    // its ALTER is reliably hit. The shadow swap's own ALTERs (SET SCHEMA, RLS flags) are not
    // part of the race.
    await raw.unsafe(`CREATE OR REPLACE FUNCTION "test_slow_alter_table"() RETURNS event_trigger
      LANGUAGE plpgsql AS $$ BEGIN
        IF current_query() ILIKE '%ADD COLUMN%' THEN PERFORM pg_sleep(0.3); END IF;
      END $$`);
    await raw.unsafe(`CREATE EVENT TRIGGER "test_slow_alter_table" ON ddl_command_start
      WHEN TAG IN ('ALTER TABLE') EXECUTE FUNCTION "test_slow_alter_table"()`);
    const crashes: string[] = [];
    try {
      for (let round = 0; round < 3; round++) {
        await raw.unsafe(`DROP TABLE IF EXISTS "kumiko_pii_backfill_state"`);
        const settled = await Promise.allSettled(Array.from({ length: 4 }, () => backfill()));
        for (const outcome of settled) {
          if (outcome.status === "rejected") crashes.push(String(outcome.reason));
        }
      }
    } finally {
      await raw.unsafe(`DROP EVENT TRIGGER IF EXISTS "test_slow_alter_table"`);
      await raw.unsafe(`DROP FUNCTION IF EXISTS "test_slow_alter_table"()`);
      await superuser.close();
    }
    expect(crashes).toEqual([]);
    expect(await decryptedContacts()).toEqual(contacts);
  });
});
