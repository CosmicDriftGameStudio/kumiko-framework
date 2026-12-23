// backfillEventPiiEncryption: pre-KMS plaintext events get re-
// encrypted in place — entity lifecycle payloads (created / updated
// changes+previous / forgotten previous) AND catalogued custom events.
// Pre-KMS-forgotten subjects (detectable only via their *.forgotten event)
// get [[erased]] instead of a freshly minted key. After the backfill,
// applyEntityEvent (the rebuild primitive) materializes ciphertext AND the
// blind-index column, so equality lookups keep working.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { configureEventPiiCatalog } from "../../crypto/event-pii.ts";
import {
  configureBlindIndexKey,
  configuredEventPiiCatalog,
  configurePiiSubjectKms,
  decryptPiiValueForSubject,
  encryptPiiValueForSubject,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_CIPHERTEXT_PREFIX,
  PII_ERASED_SENTINEL,
} from "../../crypto/index.ts";
import { KeyNotFoundError } from "../../crypto/kms-adapter.ts";
import { PgKmsAdapter } from "../../crypto/pg-kms-adapter.ts";
import { applyEntityEvent } from "../../db/apply-entity-event.ts";
import { backfillEventPiiEncryption } from "../../db/queries/backfill-pii.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { asRawClient, fetchOne } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { withExecutorManagedWrites } from "../../db/tenant-db.ts";
import { defineFeature } from "../../engine/define-feature.ts";
import { createEntity, createFileField, createTextField } from "../../engine/factories.ts";
import { createRegistry } from "../../engine/registry.ts";
import type { Registry, TenantId } from "../../engine/types/index.ts";
import { generateId } from "../../utils/index.ts";
import { append, loadAggregate } from "../event-store.ts";

const TENANT = "00000000-0000-4000-8000-000000000001" as TenantId;
const BIDX_KEY = Buffer.alloc(32, 5).toString("base64");

const contactEntity = createEntity({
  name: "contact",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "exact" }),
    displayName: createTextField({ personal: false, reason: "test_fixture" }),
    avatar: createFileField({ personal: "self" }),
  },
});
const contactTable = buildEntityTable(contactEntity);

const crmFeature = defineFeature("crm", (r) => {
  r.entity(contactEntity);
});

// Qualified event-type strings are kebab-case (qn/toKebab, feature-config-
// events-jobs.ts) — captured from defineEvent's own return value instead of
// hand-written, so a camelCase event name (tenantNote → tenant-note) can
// never drift from what the catalog is actually keyed by.
let PING_EVENT_TYPE: string;
let PING_TENANT_EVENT_TYPE: string;
const pingSchema = z.object({
  targetId: z.string().nullable(),
  address: z.string().nullable(),
});
const mailerFeature = defineFeature("mailer", (r) => {
  // targetId is nullable, so the stance has to say what happens without an
  // owner — the two events below cover both declarations.
  PING_EVENT_TYPE = r.defineEvent("ping", pingSchema, {
    piiFields: { address: { personal: { of: "targetId", whenAbsent: "plaintext" } } },
  }).name;
  PING_TENANT_EVENT_TYPE = r.defineEvent("pingTenant", pingSchema, {
    piiFields: { address: { personal: { of: "targetId", whenAbsent: "tenant" } } },
  }).name;
});

// Custom events declaring a tenant/self subject — no entity,
// pure catalog events — proving the catalog branch resolves through the
// same resolveEventSubject the live append path uses.
let TENANT_NOTE_EVENT_TYPE: string;
let SELF_NOTE_EVENT_TYPE: string;
const signalsFeature = defineFeature("signals", (r) => {
  TENANT_NOTE_EVENT_TYPE = r.defineEvent("tenantNote", z.object({ note: z.string().nullable() }), {
    piiFields: { note: { personal: "tenant" } },
  }).name;
  SELF_NOTE_EVENT_TYPE = r.defineEvent("selfNote", z.object({ note: z.string().nullable() }), {
    piiFields: { note: { personal: "self" } },
  }).name;
});

// personal: { of } (not "self") — the named owner field can legitimately be
// absent from an old event's payload, unlike contact.email (self-subject via row id).
const noteEntity = createEntity({
  name: "note",
  fields: {
    authorId: createTextField({ personal: false, reason: "test_fixture" }),
    body: createTextField({ personal: { of: "authorId" }, find: "none" }),
  },
});
const noteTable = buildEntityTable(noteEntity);

const memoEntity = createEntity({
  name: "memo",
  fields: {
    ownerId: createTextField({ personal: "ref" }),
    body: createTextField({ personal: { of: "ownerId", whenAbsent: "tenant" }, find: "none" }),
  },
});
const memoTable = buildEntityTable(memoEntity);

// whenAbsent: "self" — an ownerless row is keyed on the record itself.
const slipEntity = createEntity({
  name: "slip",
  fields: {
    ownerId: createTextField({ personal: "ref" }),
    body: createTextField({ personal: { of: "ownerId", whenAbsent: "self" }, find: "none" }),
  },
});
const slipTable = buildEntityTable(slipEntity);

// The field is its own owner, like tenant-invitation.invitedBy.
const inviteEntity = createEntity({
  name: "invite",
  fields: {
    label: createTextField({ personal: false, reason: "test_fixture" }),
    invitedBy: createTextField({ personal: { of: "invitedBy" }, find: "none" }),
  },
});
const inviteTable = buildEntityTable(inviteEntity);

const notesFeature = defineFeature("notes", (r) => {
  r.entity(inviteEntity);
  r.entity(noteEntity);
  r.entity(memoEntity);
  r.entity(slipEntity);
});

// personal: { of: "id" } → recordOwned: the row
// itself is the subject, not a user/tenant reachable via an owner field.
// This fixture proves the pre-existing generic backfill already covers the
// record subject kind for lifecycle events, no new code needed.
const surveyEntity = createEntity({
  name: "survey",
  fields: {
    answer: createTextField({ personal: { of: "id" }, find: "none" }),
  },
});
const surveyTable = buildEntityTable(surveyEntity);
const surveyFeature = defineFeature("survey", (r) => {
  r.entity(surveyEntity);
});

let testDb: TestDb;
let registry: Registry;
let kms: InMemoryKmsAdapter;

const REKEY = { resolveOwnerFromProjection: true, rekeyTenantKeyedOwnerFields: true } as const;
const kmsCtx = { requestId: "test" };
const INVITER = "inviter-user-id";

type Fields = Record<string, unknown>;
type Diff = { changes: Fields; previous: Fields };

async function appendPlain(
  aggregateId: string,
  aggregateType: string,
  type: string,
  payload: Fields,
  expectedVersion = 0,
): Promise<void> {
  await append(testDb.db, {
    aggregateId,
    aggregateType,
    tenantId: TENANT,
    expectedVersion,
    type,
    payload,
    metadata: { userId: "system" },
  });
}

const appendCreated = (id: string, entity: string, fields: Fields) =>
  appendPlain(id, entity, `${entity}.created`, { id, ...fields });

const appendUpdated = (id: string, entity: string, diff: Diff) =>
  appendPlain(id, entity, `${entity}.updated`, diff, 1);

const appendForgotten = (id: string, entity: string, previous: Fields) =>
  appendPlain(id, entity, `${entity}.forgotten`, { previous: { id, ...previous } }, 1);

const backfill = (options?: Parameters<typeof backfillEventPiiEncryption>[2]) =>
  backfillEventPiiEncryption(testDb.db, registry, options);

async function payloadOf(id: string, index = 0): Promise<Fields> {
  const events = await loadAggregate(testDb.db, id, TENANT);
  return events[index]?.payload as Fields;
}

const diffOf = async (id: string, index: number) => (await payloadOf(id, index)) as Diff;

async function insertProjectionRow(
  tableName: string,
  columns: "author_id, body" | "owner_id, body" | "invited_by",
  id: string,
  ...values: string[]
): Promise<void> {
  const placeholders = ["$1", "$2", ...values.map((_, i) => `$${i + 3}`)].join(", ");
  await asRawClient(testDb.db).unsafe(
    `INSERT INTO "${tableName}" (id, tenant_id, ${columns}) VALUES (${placeholders})`,
    [id, TENANT, ...values],
  );
}

const insertNoteRow = (id: string, authorId: string) =>
  insertProjectionRow(noteTable.tableName, "author_id, body", id, authorId, "projection-row-body");

const insertMemoRow = (id: string, ownerId: string) =>
  insertProjectionRow(memoTable.tableName, "owner_id, body", id, ownerId, "projection-row-body");

const insertInviteRow = (id: string, invitedBy: string) =>
  insertProjectionRow(inviteTable.tableName, "invited_by", id, invitedBy);

beforeAll(async () => {
  testDb = await createTestDb();
  registry = createRegistry([
    crmFeature,
    mailerFeature,
    notesFeature,
    surveyFeature,
    signalsFeature,
  ]);
  await unsafeCreateEntityTable(testDb.db, contactEntity, "contact");
  await unsafeCreateEntityTable(testDb.db, noteEntity, "note");
  await unsafeCreateEntityTable(testDb.db, memoEntity, "memo");
  await unsafeCreateEntityTable(testDb.db, slipEntity, "slip");
  await unsafeCreateEntityTable(testDb.db, inviteEntity, "invite");
  await unsafeCreateEntityTable(testDb.db, surveyEntity, "survey");
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE "kumiko_events" RESTART IDENTITY`),
  );
  await resetTestTables(testDb.db, [
    contactTable,
    noteTable,
    memoTable,
    slipTable,
    inviteTable,
    surveyTable,
  ]);
  // Plaintext era: NO KMS while the legacy events are appended.
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

function armKms(): void {
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
}

async function eraseSubject(subject: Parameters<InMemoryKmsAdapter["createKey"]>[0]) {
  await kms.createKey(subject);
  await kms.eraseKey(subject);
}

describe("backfillEventPiiEncryption", () => {
  test("encrypts entity lifecycle payloads: created flat, updated changes+previous", async () => {
    const c1 = generateId();
    await appendCreated(c1, "contact", { email: "old@x.com", displayName: "Alice" });
    await appendUpdated(c1, "contact", {
      changes: { email: "new@x.com" },
      previous: { id: c1, email: "old@x.com" },
    });

    armKms();
    const result = await backfill();

    expect(result.failures).toEqual([]);
    expect(result.updatedEvents).toBe(2);
    expect(result.encryptedFields).toBe(3);

    const created = await payloadOf(c1);
    expect(isPiiCiphertext(created["email"])).toBe(true);
    expect(String(created["email"])).toContain(`user:${c1}`);
    expect(created["displayName"]).toBe("Alice");

    const updated = await diffOf(c1, 1);
    expect(isPiiCiphertext(updated.changes["email"])).toBe(true);
    expect(isPiiCiphertext(updated.previous["email"])).toBe(true);
  });

  test("leaves a personal file field's fileRef uuid plaintext while encrypting the text PII", async () => {
    const c3 = generateId();
    const avatarRef = generateId();
    await appendCreated(c3, "contact", { email: "pic@x.com", avatar: avatarRef });

    armKms();
    const result = await backfill();

    expect(result.failures).toEqual([]);
    expect(result.encryptedFields).toBe(1);
    const created = await payloadOf(c3);
    expect(isPiiCiphertext(created["email"])).toBe(true);
    expect(created["avatar"]).toBe(avatarRef);
  });

  test("pre-KMS-forgotten aggregate gets [[erased]], not a fresh key", async () => {
    const c2 = generateId();
    await appendCreated(c2, "contact", { email: "gone@x.com" });
    await appendForgotten(c2, "contact", { email: "gone@x.com" });

    armKms();
    const result = await backfill();

    expect(result.failures).toEqual([]);
    expect(result.erasedFields).toBe(2);
    expect((await payloadOf(c2))["email"]).toBe(PII_ERASED_SENTINEL);
    expect((await diffOf(c2, 1)).previous["email"]).toBe(PII_ERASED_SENTINEL);
  });

  test("catalogued custom events: encrypt under target's DEK; forgotten target → [[erased]]", async () => {
    const forgottenUser = generateId();
    await appendCreated(forgottenUser, "contact", { email: "f@x.com" });
    await appendForgotten(forgottenUser, "contact", { email: "f@x.com" });

    const p1 = generateId();
    const p2 = generateId();
    const p3 = generateId();
    await appendPlain(p1, "ping", PING_EVENT_TYPE, { targetId: "u-7", address: "u7@x.com" });
    await appendPlain(p2, "ping", PING_EVENT_TYPE, {
      targetId: forgottenUser,
      address: "f@x.com",
    });
    await appendPlain(p3, "ping", PING_EVENT_TYPE, { targetId: null, address: "ops@x.com" });

    armKms();
    const result = await backfill();

    expect(result.failures).toEqual([]);
    const alive = await payloadOf(p1);
    expect(isPiiCiphertext(alive["address"])).toBe(true);
    expect(String(alive["address"])).toContain("user:u-7");
    expect((await payloadOf(p2))["address"]).toBe(PII_ERASED_SENTINEL);
    // No subject and whenAbsent: "plaintext" → declared, stays plaintext.
    expect((await payloadOf(p3))["address"]).toBe("ops@x.com");
  });

  test('an absent owner with whenAbsent: "tenant" backfills under the tenant key', async () => {
    const p4 = generateId();
    await appendPlain(p4, "ping", PING_TENANT_EVENT_TYPE, {
      targetId: null,
      address: "ops@x.com",
    });

    armKms();
    expect((await backfill()).failures).toEqual([]);

    const row = await payloadOf(p4);
    expect(isPiiCiphertext(row["address"])).toBe(true);
    expect(String(row["address"])).toContain(`tenant:${TENANT}`);
  });

  test("unresolvable catalog subject fails without the owner-resolution retry hint", async () => {
    // Legacy row: appended while the event type was not yet catalogued, so the
    // live owner resolution (which rejects an unshreddable aggregateType) never ran.
    const catalog = configuredEventPiiCatalog();
    configureEventPiiCatalog(new Map());
    try {
      await appendPlain(generateId(), "Bad Type!", SELF_NOTE_EVENT_TYPE, { note: "secret" });
    } finally {
      configureEventPiiCatalog(catalog);
    }

    armKms();
    const result = await backfill();

    expect(result.failures).toHaveLength(1);
    const reason = result.failures[0]?.reason ?? "";
    expect(reason).toContain("catalog event subject unresolvable");
    expect(reason).not.toContain("resolveOwnerFromProjection");
  });

  test("idempotent: second run updates nothing; dryRun writes nothing", async () => {
    const c1 = generateId();
    await appendCreated(c1, "contact", { email: "a@x.com" });

    armKms();
    expect((await backfill({ dryRun: true })).updatedEvents).toBe(1);
    expect((await payloadOf(c1))["email"]).toBe("a@x.com");

    expect((await backfill()).updatedEvents).toBe(1);
    const second = await backfill();
    expect(second.updatedEvents).toBe(0);
    expect(second.failures).toEqual([]);
  });

  test("dryRun mints no subject key and predicts the real run's counters exactly", async () => {
    const c1 = generateId();
    await appendCreated(c1, "contact", { email: "a@x.com" });

    armKms();
    const dry = await backfill({ dryRun: true });
    expect(dry.failures).toEqual([]);
    expect(dry.encryptedFields).toBe(1);

    // No key exists in the separate subject-keys store — dry-run must not
    // have called kms.createKey.
    await expect(kms.getKey({ kind: "user", userId: c1 })).rejects.toThrow(KeyNotFoundError);

    const real = await backfill();
    expect(real.updatedEvents).toBe(dry.updatedEvents);
    expect(real.encryptedFields).toBe(dry.encryptedFields);
    expect(real.erasedFields).toBe(dry.erasedFields);
    expect(real.ownerFromProjection).toBe(dry.ownerFromProjection);
    expect(real.erasedUnresolvable).toBe(dry.erasedUnresolvable);
  });

  // The prod bug this guards only ever manifested against a real subject-keys store
  // (kumiko_subject_keys 20→22 rows during a dry run); InMemoryKmsAdapter has no row store to
  // leak into, so run the same invariant against PgKmsAdapter and assert on the table itself.
  test("dryRun against PgKmsAdapter mints no row in kumiko_subject_keys", async () => {
    const c1 = generateId();
    await appendCreated(c1, "contact", { email: "a@x.com" });

    const baseUrl = process.env["TEST_DATABASE_URL"];
    if (!baseUrl) throw new Error("Missing required env var: TEST_DATABASE_URL");
    const testDbUrl = new URL(baseUrl);
    testDbUrl.pathname = `/${testDb.dbName}`;
    const pgKms = new PgKmsAdapter({
      databaseUrl: testDbUrl.href,
      platformKek: randomBytes(32).toString("base64"),
      maxConnections: 1,
    });
    const keyCount = async () => {
      const rows = (await asRawClient(testDb.db).unsafe(
        `SELECT count(*)::int AS n FROM kumiko_subject_keys`,
      )) as ReadonlyArray<{ n: number }>;
      return rows[0]?.n;
    };
    const userKey = () =>
      pgKms.getKey({ kind: "user", userId: c1 }, { requestId: "backfill-pii-test" });
    try {
      // health() creates kumiko_subject_keys lazily so the counts below see
      // a real (empty) table instead of failing on "relation does not exist".
      await pgKms.health();
      configurePiiSubjectKms(pgKms);

      const before = await keyCount();

      const dry = await backfill({ dryRun: true });
      expect(dry.failures).toEqual([]);
      expect(dry.encryptedFields).toBe(1);
      expect(await keyCount()).toBe(before);
      await expect(userKey()).rejects.toThrow(KeyNotFoundError);

      // The real run mints exactly one row through the same Pg path, so the invariant above is
      // not just an adapter that never creates rows at all.
      expect((await backfill()).encryptedFields).toBe(1);
      expect(await keyCount()).toBe((before ?? 0) + 1);
      await expect(userKey()).resolves.toBeInstanceOf(Buffer);
    } finally {
      await pgKms.close();
    }
  });

  test("dryRun on a KMS-era-erased subject (no *.forgotten event) predicts [[erased]] without touching the key store", async () => {
    const author = generateId();
    const noteId = generateId();
    await appendCreated(noteId, "note", { authorId: author, body: "secret" });

    armKms();
    // Layer 1 (header comment): a subject erased in the KMS era, with no
    // *.forgotten event on the stream to catch it via isForgottenSubject.
    await eraseSubject({ kind: "user", userId: author });

    const dry = await backfill({ dryRun: true });
    expect(dry.failures).toEqual([]);
    expect(dry.erasedFields).toBe(1);
    expect(dry.encryptedFields).toBe(0);
    expect((await payloadOf(noteId))["body"]).toBe("secret");

    const real = await backfill();
    expect(real.erasedFields).toBe(dry.erasedFields);
    expect(real.encryptedFields).toBe(dry.encryptedFields);
  });

  // "u-7" comes from the event payload, not from aggregate_id: the catalog path is the one that
  // would mint a key for a subject that never existed anywhere else (reported prod symptom).
  test("dryRun over a catalogued custom event mints no key for its payload-resolved subject", async () => {
    await appendPlain(generateId(), "ping", PING_EVENT_TYPE, {
      targetId: "u-7",
      address: "u7@x.com",
    });

    armKms();
    const dry = await backfill({ dryRun: true });
    expect(dry.failures).toEqual([]);
    expect(dry.encryptedFields).toBe(1);
    await expect(kms.getKey({ kind: "user", userId: "u-7" })).rejects.toThrow(KeyNotFoundError);

    expect((await backfill()).encryptedFields).toBe(dry.encryptedFields);
  });

  test("small batchSize pages through the estate completely", async () => {
    const ids = [generateId(), generateId(), generateId(), generateId(), generateId()];
    for (const id of ids) await appendCreated(id, "contact", { email: `${id}@x.com` });

    armKms();
    const result = await backfill({ batchSize: 2 });
    expect(result.scannedEvents).toBe(5);
    expect(result.updatedEvents).toBe(5);
  });

  test("after backfill, applyEntityEvent (rebuild) materializes ciphertext + blind index", async () => {
    const c1 = generateId();
    await appendCreated(c1, "contact", { email: "login@x.com" });

    armKms();
    configureBlindIndexKey(BIDX_KEY);
    await backfill();

    const [created] = await loadAggregate(testDb.db, c1, TENANT);
    if (!created) throw new Error("missing created event");
    await applyEntityEvent(
      created,
      contactTable,
      contactEntity,
      withExecutorManagedWrites(testDb.db),
    );

    const row = await fetchOne(testDb.db, contactTable, { id: c1 });
    expect(isPiiCiphertext(row?.["email"])).toBe(true);
    const rawRows = (await asRawClient(testDb.db).unsafe(
      `SELECT "email_bidx" FROM "${contactTable.tableName}" WHERE "id" = $1`,
      [c1],
    )) as ReadonlyArray<Fields>;
    expect(String(rawRows[0]?.["email_bidx"])).toStartWith("kumiko-bidx:v1:");
  });

  test("throws without a configured KMS", async () => {
    await expect(backfill()).rejects.toThrow(/requires a configured subject KMS/);
  });
});

describe("backfillEventPiiEncryption: owner-resolution chain", () => {
  // Legacy event predating the authorId column — payload never carried it.
  const appendOwnerlessNote = (noteId: string) =>
    appendCreated(noteId, "note", { body: "old plaintext note" });

  test("payload missing owner + projection row has it: resolveOwnerFromProjection encrypts, no failures", async () => {
    const author = generateId();
    const noteId = generateId();
    await insertNoteRow(noteId, author);
    await appendOwnerlessNote(noteId);

    armKms();
    const result = await backfill({ resolveOwnerFromProjection: true });

    expect(result.failures).toEqual([]);
    expect(result.encryptedFields).toBe(1);
    expect(result.ownerFromProjection).toBe(1);
    const created = await payloadOf(noteId);
    expect(isPiiCiphertext(created["body"])).toBe(true);
    expect(String(created["body"])).toContain(`user:${author}`);
  });

  test("same event without the flags: stays in failures (default behavior unchanged)", async () => {
    const noteId = generateId();
    await insertNoteRow(noteId, generateId());
    await appendOwnerlessNote(noteId);

    armKms();
    const result = await backfill();

    expect(result.encryptedFields).toBe(0);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]?.reason).toContain("resolveOwnerFromProjection");
    expect(result.failures[0]?.reason).toContain("eraseUnresolvableSubjects");
    expect((await payloadOf(noteId))["body"]).toBe("old plaintext note");
  });

  test("owner missing from payload AND projection: eraseUnresolvableSubjects sentinels the field", async () => {
    const noteId = generateId();
    // No projection row for this aggregate — hard-deleted, or never rebuilt.
    await appendCreated(noteId, "note", { body: "orphaned note" });

    armKms();
    const result = await backfill({
      resolveOwnerFromProjection: true,
      eraseUnresolvableSubjects: true,
    });

    expect(result.failures).toEqual([]);
    expect(result.erasedFields).toBe(1);
    expect(result.erasedUnresolvable).toBe(1);
    expect((await payloadOf(noteId))["body"]).toBe(PII_ERASED_SENTINEL);
  });

  test("already-ciphertext field with unresolvable owner is left untouched (no data loss)", async () => {
    // Produce genuine ciphertext under a real, resolvable subject first.
    const seedId = generateId();
    await appendCreated(seedId, "note", { authorId: generateId(), body: "seed" });

    armKms();
    await backfill();
    const ciphertext = (await payloadOf(seedId))["body"];
    expect(isPiiCiphertext(ciphertext)).toBe(true);

    // New event: body already holds that ciphertext, owner unresolvable
    // (no authorId in payload, no projection row for THIS aggregate).
    const noteId = generateId();
    await appendCreated(noteId, "note", { body: ciphertext });

    const result = await backfill({
      resolveOwnerFromProjection: true,
      eraseUnresolvableSubjects: true,
    });

    expect(result.failures).toEqual([]);
    expect(result.erasedUnresolvable).toBe(0);
    expect(result.encryptedFields).toBe(0);
    expect(result.erasedFields).toBe(0);
    expect((await payloadOf(noteId))["body"]).toBe(ciphertext);
  });

  // Ownership changed since this event was written: the payload is the historical truth, the
  // projection only today's state. Stage 2 fills gaps, never overrides what stage 1 resolved.
  test("payload owner differs from projection owner: payload wins, ownerFromProjection stays 0", async () => {
    const payloadAuthor = generateId();
    const noteId = generateId();
    await insertNoteRow(noteId, generateId());
    await appendCreated(noteId, "note", { authorId: payloadAuthor, body: "old plaintext note" });

    armKms();
    const result = await backfill({ resolveOwnerFromProjection: true });

    expect(result.failures).toEqual([]);
    expect(result.encryptedFields).toBe(1);
    expect(result.ownerFromProjection).toBe(0);
    const created = await payloadOf(noteId);
    expect(isPiiCiphertext(created["body"])).toBe(true);
    expect(String(created["body"])).toContain(`user:${payloadAuthor}`);
  });

  test("pii field absent from the section with an unresolvable owner: skipped, no failure (no flags)", async () => {
    // No "body" key at all, no authorId, no projection row — the value
    // guard skips owner resolution entirely before it could ever fail.
    await appendCreated(generateId(), "note", {});

    armKms();
    const result = await backfill();

    expect(result.failures).toEqual([]);
    expect(result.updatedEvents).toBe(0);
  });
});

describe("backfillEventPiiEncryption: whenAbsent owner chain", () => {
  test("previous.owner null, changes.owner set: previous encrypts under the user, like live", async () => {
    const user = generateId();
    const memoId = generateId();
    await appendCreated(memoId, "memo", { ownerId: null });
    await appendUpdated(memoId, "memo", {
      changes: { ownerId: user, body: "new body" },
      previous: { id: memoId, ownerId: null, body: "old body" },
    });

    armKms();
    expect((await backfill()).failures).toEqual([]);

    const { changes, previous } = await diffOf(memoId, 1);
    expect(String(changes["body"])).toContain(`user:${user}`);
    expect(String(previous["body"])).toContain(`user:${user}`);
  });

  test("owner null everywhere: encrypts under the tenant key", async () => {
    const memoId = generateId();
    await appendPlain(memoId, "memo", "memo.updated", {
      changes: { body: "new body" },
      previous: { id: memoId, ownerId: null, body: "old body" },
    });

    armKms();
    expect((await backfill()).failures).toEqual([]);

    const { changes, previous } = await diffOf(memoId, 0);
    expect(String(changes["body"])).toContain(`tenant:${TENANT}`);
    expect(String(previous["body"])).toContain(`tenant:${TENANT}`);
  });

  test("payload without owner, projection row has it: the projection wins over whenAbsent", async () => {
    const user = generateId();
    const memoId = generateId();
    await insertMemoRow(memoId, user);
    await appendCreated(memoId, "memo", { body: "old plaintext" });

    armKms();
    const result = await backfill({ resolveOwnerFromProjection: true });

    expect(result.failures).toEqual([]);
    expect(result.ownerFromProjection).toBe(1);
    const created = await payloadOf(memoId);
    expect(String(created["body"])).toContain(`user:${user}`);
    expect(String(created["body"])).not.toContain("tenant:");
  });
});

describe("backfillEventPiiEncryption: explicit null owner is not a missing owner", () => {
  test("created with ownerId: null stays tenant-keyed even though the projection names an owner now", async () => {
    const memoId = generateId();
    await insertMemoRow(memoId, generateId());
    await appendCreated(memoId, "memo", { ownerId: null, body: "old plaintext" });

    armKms();
    const result = await backfill({ resolveOwnerFromProjection: true });

    expect(result.failures).toEqual([]);
    expect(result.ownerFromProjection).toBe(0);
    expect(String((await payloadOf(memoId))["body"])).toContain(`tenant:${TENANT}`);
  });
});

// "Legacy data: plaintext free text in kumiko_events". The recordOwned ("record") subject kind
// covers row-scoped free text with no user/tenant owner. Nothing in the resolution path
// (subject-resolver.ts / pii-field-encryption.ts) special-cases subject kind, so these tests pin
// down that the backfill covers it for lifecycle events with zero new code.
describe("backfillEventPiiEncryption: record subject", () => {
  // Exact prefix, not just "contains": the entity segment must be the registry name
  // forget-subject resolves ("survey"), not the table name or a divergent aggregate_type —
  // a wrong segment would make the ciphertext unreachable by record-forget.
  const recordPrefix = (id: string) => `${PII_CIPHERTEXT_PREFIX}record:survey:${id}:`;

  test("encrypts a lifecycle payload under record:<entity>:<id>, not user:<id>", async () => {
    const s1 = generateId();
    await appendCreated(s1, "survey", { answer: "plaintext answer" });

    armKms();
    const result = await backfill();

    expect(result.failures).toEqual([]);
    expect(result.updatedEvents).toBe(1);
    expect(result.encryptedFields).toBe(1);
    // The subject is the row's own id, always present on the event: neither
    // owner-resolution fallback (stage 2/3) is used.
    expect(result.ownerFromProjection).toBe(0);
    expect(result.erasedUnresolvable).toBe(0);

    const created = await payloadOf(s1);
    expect(isPiiCiphertext(created["answer"])).toBe(true);
    expect(String(created["answer"])).toStartWith(recordPrefix(s1));
    expect(String(created["answer"])).not.toContain(`user:${s1}`);
  });

  test("encrypts changes+previous on an update the same way", async () => {
    const s2 = generateId();
    await appendCreated(s2, "survey", { answer: "first" });
    await appendUpdated(s2, "survey", {
      changes: { answer: "second" },
      previous: { id: s2, answer: "first" },
    });

    armKms();
    const result = await backfill();
    expect(result.failures).toEqual([]);
    expect(result.updatedEvents).toBe(2);

    const updated = await diffOf(s2, 1);
    expect(String(updated.changes["answer"])).toStartWith(recordPrefix(s2));
    expect(String(updated.previous["answer"])).toStartWith(recordPrefix(s2));
  });

  test("a pre-KMS-forgotten row gets [[erased]], not a fresh record key", async () => {
    const s3 = generateId();
    await appendCreated(s3, "survey", { answer: "secret" });
    await appendForgotten(s3, "survey", { answer: "secret" });

    armKms();
    const result = await backfill();

    expect(result.failures).toEqual([]);
    expect(result.erasedFields).toBe(2);
    expect((await payloadOf(s3))["answer"]).toBe(PII_ERASED_SENTINEL);
    expect((await diffOf(s3, 1)).previous["answer"]).toBe(PII_ERASED_SENTINEL);
  });

  test("idempotent: a second run touches nothing", async () => {
    await appendCreated(generateId(), "survey", { answer: "once" });

    armKms();
    expect((await backfill()).updatedEvents).toBe(1);
    const second = await backfill();
    expect(second.updatedEvents).toBe(0);
    expect(second.failures).toEqual([]);
  });
});

describe("backfillEventPiiEncryption: raw jsonb column type", () => {
  // The UPDATE used to JSON.stringify outcome.payload before the ::jsonb cast; Bun.SQL already
  // serializes objects, so the column held a jsonb STRING scalar. loadAggregate stayed green (the
  // typed read path re-parses string-shaped jsonb), only raw SQL consumers (GDPR exports, MSP
  // replays) saw it — so assert on the column type directly.
  test("UPDATE writes payload as a jsonb object, not a double-encoded string", async () => {
    const c1 = generateId();
    await appendCreated(c1, "contact", { email: "raw@x.com" });

    armKms();
    expect((await backfill()).updatedEvents).toBe(1);

    const rows = (await asRawClient(testDb.db).unsafe(
      `SELECT jsonb_typeof(payload) AS t FROM "kumiko_events" WHERE aggregate_id = $1`,
      [c1],
    )) as ReadonlyArray<{ t: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.t).toBe("object");
  });
});

// The security-critical invariant: a catalogued field must resolve to the IDENTICAL subject key
// at live-append time and in the backfill (both go through resolveEventSubject). If they diverged,
// an Art. 17 erase of one key would leave the other path's ciphertext readable.
describe("backfillEventPiiEncryption: catalog subject kinds match live append", () => {
  async function backfillBesideLiveAppend(
    aggregateType: string,
    type: string,
    preKmsPayload: Fields,
    livePayload: Fields,
  ) {
    const preKmsId = generateId();
    await appendPlain(preKmsId, aggregateType, type, preKmsPayload);

    armKms();
    const liveId = generateId();
    await appendPlain(liveId, aggregateType, type, livePayload);

    await backfill();

    const backfilled = await payloadOf(preKmsId);
    return { preKmsId, liveId, backfilled, live: await payloadOf(liveId) };
  }

  test("user subject: backfill and live append encrypt under the same subject key", async () => {
    const { backfilled, live } = await backfillBesideLiveAppend(
      "ping",
      PING_EVENT_TYPE,
      { targetId: "u-42", address: "pre-kms@x.com" },
      { targetId: "u-42", address: "live@x.com" },
    );
    expect(String(backfilled["address"])).toContain("user:u-42");
    expect(String(live["address"])).toContain("user:u-42");
  });

  test("tenant subject: backfill and live append encrypt under the same subject key", async () => {
    const { backfilled, live } = await backfillBesideLiveAppend(
      "signal",
      TENANT_NOTE_EVENT_TYPE,
      { note: "pre-kms" },
      { note: "live" },
    );
    expect(String(backfilled["note"])).toContain(`tenant:${TENANT}`);
    expect(String(live["note"])).toContain(`tenant:${TENANT}`);
  });

  test("self (record) subject: backfill and live append encrypt each under its own aggregate's key", async () => {
    const { preKmsId, liveId, backfilled, live } = await backfillBesideLiveAppend(
      "signal",
      SELF_NOTE_EVENT_TYPE,
      { note: "pre-kms" },
      { note: "live" },
    );
    expect(String(backfilled["note"])).toContain(`record:signal:${preKmsId}`);
    expect(String(live["note"])).toContain(`record:signal:${liveId}`);
  });
});

const encryptFor = (
  subject: Parameters<typeof encryptPiiValueForSubject>[1],
  value: string,
  field: string,
) => encryptPiiValueForSubject(kms, subject, value, kmsCtx, field);

const decrypt = (value: string, field: string) =>
  decryptPiiValueForSubject(kms, value, kmsCtx, field);

describe("backfillEventPiiEncryption: whenAbsent self", () => {
  const slipBody = async (id: string) => String((await payloadOf(id))?.["body"]);
  const recordPrefix = (id: string) => `${PII_CIPHERTEXT_PREFIX}record:slip:${id}:`;

  // Written while the field still declared whenAbsent: "tenant".
  async function appendTenantKeyedSlip(slipId: string, ownerId: string | null): Promise<void> {
    armKms();
    const legacy = await encryptFor({ kind: "tenant", tenantId: TENANT }, "Alice", "body");
    await appendCreated(slipId, "slip", { ownerId, body: legacy });
  }

  test("plaintext of an ownerless row is encrypted under the record key", async () => {
    const slipId = generateId();
    await appendCreated(slipId, "slip", { ownerId: null, body: "Alice" });

    armKms();
    const result = await backfill();

    expect(result.failures).toEqual([]);
    const body = await slipBody(slipId);
    expect(body).toStartWith(recordPrefix(slipId));
    expect(await decrypt(body, "body")).toBe("Alice");
  });

  test("tenant-keyed value of an ownerless row moves under the record key; a second run changes nothing", async () => {
    const slipId = generateId();
    await appendTenantKeyedSlip(slipId, null);

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(1);
    const body = await slipBody(slipId);
    expect(body).toStartWith(recordPrefix(slipId));
    expect(await decrypt(body, "body")).toBe("Alice");

    expect((await backfill(REKEY)).updatedEvents).toBe(0);
    expect(await slipBody(slipId)).toBe(body);
  });

  test("tenant-keyed value of a row whose event names an owner moves under that user, not the record", async () => {
    const user = generateId();
    const slipId = generateId();
    await appendTenantKeyedSlip(slipId, user);

    expect((await backfill(REKEY)).failures).toEqual([]);
    expect(await slipBody(slipId)).toStartWith(`${PII_CIPHERTEXT_PREFIX}user:${user}:`);
  });

  test("record already forgotten: the value becomes the erased sentinel", async () => {
    const slipId = generateId();
    await appendTenantKeyedSlip(slipId, null);
    await eraseSubject({ kind: "record", entity: "slip", id: slipId });

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.erasedFields).toBe(1);
    expect(await slipBody(slipId)).toBe(PII_ERASED_SENTINEL);
  });

  test("dryRun predicts the re-key and writes nothing", async () => {
    const slipId = generateId();
    await appendTenantKeyedSlip(slipId, null);
    const before = await slipBody(slipId);

    const result = await backfill({ ...REKEY, dryRun: true });

    expect(result.rekeyedFields).toBe(1);
    expect(await slipBody(slipId)).toBe(before);
  });
});

describe("backfillEventPiiEncryption: self-owned personal field", () => {
  async function invitedByOf(
    id: string,
    index: number,
    section: "payload" | "previous",
  ): Promise<string> {
    const payload = await payloadOf(id, index);
    const holder = section === "previous" ? (payload["previous"] as Fields) : payload;
    return String(holder["invitedBy"]);
  }

  // Appends the created event and the projection row carrying the same stored value.
  async function seedInvite(invitedBy: string): Promise<string> {
    const id = generateId();
    await appendCreated(id, "invite", { invitedBy });
    await insertInviteRow(id, invitedBy);
    return id;
  }

  async function seedTenantKeyedInvite(tenantId: TenantId) {
    const value = await encryptFor({ kind: "tenant", tenantId }, INVITER, "invitedBy");
    return { id: await seedInvite(value), value };
  }

  test("tenant-keyed value moves under the user it names; a second run keeps the length", async () => {
    armKms();
    const { id } = await seedTenantKeyedInvite(TENANT);

    expect((await backfill(REKEY)).failures).toEqual([]);
    const afterFirst = await invitedByOf(id, 0, "payload");
    expect(afterFirst).toStartWith(`${PII_CIPHERTEXT_PREFIX}user:${INVITER}:`);

    expect((await backfill(REKEY)).failures).toEqual([]);
    const afterSecond = await invitedByOf(id, 0, "payload");
    expect(afterSecond.length).toBe(afterFirst.length);
    expect(await decrypt(afterSecond, "invitedBy")).toBe(INVITER);
  });

  test("value keyed under a ciphertext-as-user subject is repaired, also in previous", async () => {
    armKms();
    const tenantSubject = { kind: "tenant", tenantId: TENANT } as const;
    const garbageUserId = await encryptFor(tenantSubject, "some other value", "label");
    const garbageKeyed = await encryptFor(
      { kind: "user", userId: garbageUserId },
      INVITER,
      "invitedBy",
    );
    const id = await seedInvite(garbageKeyed);
    await appendUpdated(id, "invite", {
      changes: { label: "accepted" },
      previous: { id, label: "new", invitedBy: garbageKeyed },
    });

    expect((await backfill(REKEY)).failures).toEqual([]);
    for (const [index, section] of [
      [0, "payload"],
      [1, "previous"],
    ] as const) {
      const repaired = await invitedByOf(id, index, section);
      expect(repaired).toStartWith(`${PII_CIPHERTEXT_PREFIX}user:${INVITER}:`);
      expect(await decrypt(repaired, "invitedBy")).toBe(INVITER);
    }
  });

  test("value the live path keyed correctly stays byte-identical over two runs", async () => {
    armKms();
    const liveKeyed = await encryptFor({ kind: "user", userId: INVITER }, INVITER, "invitedBy");
    const id = await seedInvite(liveKeyed);

    for (const run of [1, 2]) {
      expect((await backfill(REKEY)).failures, `run ${run}`).toEqual([]);
      expect(await invitedByOf(id, 0, "payload")).toBe(liveKeyed);
    }
  });

  test("owner already forgotten: the value becomes the erased sentinel", async () => {
    armKms();
    const { id } = await seedTenantKeyedInvite(TENANT);
    await eraseSubject({ kind: "user", userId: INVITER });

    expect((await backfill(REKEY)).failures).toEqual([]);
    expect(await invitedByOf(id, 0, "payload")).toBe(PII_ERASED_SENTINEL);
  });

  test("dryRun leaves the payload unchanged", async () => {
    armKms();
    const { id, value } = await seedTenantKeyedInvite(TENANT);

    expect((await backfill({ ...REKEY, dryRun: true })).rekeyedFields).toBe(1);
    expect(await invitedByOf(id, 0, "payload")).toBe(value);
  });

  test("ciphertext keyed under another tenant is untouched", async () => {
    armKms();
    const { id, value } = await seedTenantKeyedInvite(
      "00000000-0000-4000-8000-0000000000aa" as TenantId,
    );

    expect((await backfill(REKEY)).rekeyedFields).toBe(0);
    expect(await invitedByOf(id, 0, "payload")).toBe(value);
  });
});
