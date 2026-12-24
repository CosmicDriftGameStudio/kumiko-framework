import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import * as z from "zod";
import { configureEventPiiCatalog } from "../../crypto/event-pii.ts";
import {
  configureBlindIndexKey,
  configuredEventPiiCatalog,
  configurePiiSubjectKms,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "../../crypto/index.ts";
import { KeyNotFoundError } from "../../crypto/kms-adapter.ts";
import { PgKmsAdapter } from "../../crypto/pg-kms-adapter.ts";
import { applyEntityEvent } from "../../db/apply-entity-event.ts";
import { fetchOne } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { withExecutorManagedWrites } from "../../db/tenant-db.ts";
import { createEntity, createFileField, createTextField } from "../../engine/factories.ts";
import { defineFeature } from "../../engine/index.ts";
import { generateId as uuid } from "../../utils/index.ts";
import { type Fields, keyedUnder, piiBackfillStage, tenantA } from "./event-store-stage.ts";

const contactEntity = createEntity({
  name: "contact",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "exact" }),
    displayName: createTextField({ personal: false, reason: "test_fixture" }),
    avatar: createFileField({ personal: "self" }),
  },
});
const contactTable = buildEntityTable(contactEntity);

// personal: { of: "id" } makes the row itself the subject, not a user or tenant.
const surveyEntity = createEntity({
  name: "survey",
  fields: { answer: createTextField({ personal: { of: "id" }, find: "none" }) },
});

const pingSchema = z.object({ targetId: z.string().nullable(), address: z.string().nullable() });
const mailerFeature = defineFeature("mailer", (r) => ({
  ping: r.defineEvent("ping", pingSchema, {
    piiFields: { address: { personal: { of: "targetId", whenAbsent: "plaintext" } } },
  }).name,
  pingTenant: r.defineEvent("pingTenant", pingSchema, {
    piiFields: { address: { personal: { of: "targetId", whenAbsent: "tenant" } } },
  }).name,
}));

const noteSchema = z.object({ note: z.string().nullable() });
const signalsFeature = defineFeature("signals", (r) => ({
  tenantNote: r.defineEvent("tenantNote", noteSchema, {
    piiFields: { note: { personal: "tenant" } },
  }).name,
  selfNote: r.defineEvent("selfNote", noteSchema, {
    piiFields: { note: { personal: "self" } },
  }).name,
}));

const pii = piiBackfillStage([contactEntity, surveyEntity], [mailerFeature, signalsFeature]);
const { armKms, backfill, created, fieldOf, forgotten, stage, updated } = pii;

async function catalogEvent(aggregateType: string, type: string, payload: Fields) {
  const id = uuid();
  await stage.add(id, 0, type, { aggregateType, payload });
  return id;
}

const ping = (
  targetId: string | null,
  address: string,
  type: string = mailerFeature.exports.ping,
) => catalogEvent("ping", type, { targetId, address });

describe("backfillEventPiiEncryption", () => {
  test("encrypts entity lifecycle payloads: created flat, updated changes+previous", async () => {
    const id = await created("contact", { email: "old@x.com", displayName: "Alice" });
    await updated(id, "contact", { email: "new@x.com" }, { id, email: "old@x.com" });

    armKms();
    expect(await backfill()).toMatchObject({ failures: [], updatedEvents: 2, encryptedFields: 3 });

    expect(await fieldOf(id, "email")).toStartWith(keyedUnder.user(id));
    expect(await fieldOf(id, "displayName")).toBe("Alice");
    expect(await fieldOf(id, "email", 1, "changes")).toStartWith(keyedUnder.user(id));
    expect(await fieldOf(id, "email", 1, "previous")).toStartWith(keyedUnder.user(id));
  });

  test("a personal file field's fileRef uuid stays plaintext beside encrypted text", async () => {
    const avatar = uuid();
    const id = await created("contact", { email: "pic@x.com", avatar });

    armKms();
    expect(await backfill()).toMatchObject({ failures: [], encryptedFields: 1 });
    expect(isPiiCiphertext(await fieldOf(id, "email"))).toBe(true);
    expect(await fieldOf(id, "avatar")).toBe(avatar);
  });

  test.each([
    ["contact", "email"],
    ["survey", "answer"],
  ])("a pre-KMS-forgotten %s gets [[erased]], not a fresh key", async (entity, field) => {
    const id = await created(entity, { [field]: "gone@x.com" });
    await forgotten(id, entity, { [field]: "gone@x.com" });

    armKms();
    expect(await backfill()).toMatchObject({ failures: [], erasedFields: 2 });
    expect(await fieldOf(id, field)).toBe(PII_ERASED_SENTINEL);
    expect(await fieldOf(id, field, 1, "previous")).toBe(PII_ERASED_SENTINEL);
  });

  test("custom events: encrypted under the target's DEK, [[erased]] if forgotten", async () => {
    const forgottenUser = await created("contact", { email: "f@x.com" });
    await forgotten(forgottenUser, "contact", { email: "f@x.com" });
    const alive = await ping("u-7", "u7@x.com");
    const erased = await ping(forgottenUser, "f@x.com");
    const ownerless = await ping(null, "ops@x.com");

    armKms();
    expect((await backfill()).failures).toEqual([]);
    expect(await fieldOf(alive, "address")).toStartWith(keyedUnder.user("u-7"));
    expect(await fieldOf(erased, "address")).toBe(PII_ERASED_SENTINEL);
    // No subject and whenAbsent: "plaintext" → declared, stays plaintext.
    expect(await fieldOf(ownerless, "address")).toBe("ops@x.com");
  });

  test('an absent owner with whenAbsent: "tenant" backfills under the tenant key', async () => {
    const id = await ping(null, "ops@x.com", mailerFeature.exports.pingTenant);
    armKms();
    expect((await backfill()).failures).toEqual([]);
    expect(await fieldOf(id, "address")).toStartWith(keyedUnder.tenant(tenantA));
  });

  test("unresolvable catalog subject fails without the owner-resolution retry hint", async () => {
    // Appended while uncatalogued: live owner resolution would reject this aggregateType.
    const catalog = configuredEventPiiCatalog();
    configureEventPiiCatalog(new Map());
    try {
      await catalogEvent("Bad Type!", signalsFeature.exports.selfNote, { note: "secret" });
    } finally {
      configureEventPiiCatalog(catalog);
    }

    armKms();
    const { failures } = await backfill();
    expect(failures).toHaveLength(1);
    expect(failures[0]?.reason).toContain("catalog event subject unresolvable");
    expect(failures[0]?.reason).not.toContain("resolveOwnerFromProjection");
  });

  test("dryRun writes nothing; a second real run updates nothing", async () => {
    const id = await created("contact", { email: "a@x.com" });

    armKms();
    expect((await backfill({ dryRun: true })).updatedEvents).toBe(1);
    expect(await fieldOf(id, "email")).toBe("a@x.com");
    expect((await backfill()).updatedEvents).toBe(1);
    expect(await backfill()).toMatchObject({ failures: [], updatedEvents: 0 });
  });

  // The ping's subject "u-7" comes from the payload, not from aggregate_id: that path would mint
  // a key for a subject that exists nowhere else (reported prod symptom).
  test.each([
    ["an entity event", () => created("contact", { email: "a@x.com" })],
    ["a custom event's payload-resolved subject", () => ping("u-7", "u7@x.com").then(() => "u-7")],
  ])("dryRun mints no key for %s and predicts the real counters", async (_name, seed) => {
    const userId = await seed();
    armKms();
    const dry = await backfill({ dryRun: true });
    expect(dry).toMatchObject({ failures: [], encryptedFields: 1 });
    await expect(pii.kms.getKey({ kind: "user", userId })).rejects.toThrow(KeyNotFoundError);
    expect(await backfill()).toEqual(dry);
  });

  // The prod bug only showed in a real key store (kumiko_subject_keys grew during a dry run);
  // InMemoryKmsAdapter has no row store to leak into.
  test("dryRun against PgKmsAdapter mints no row in kumiko_subject_keys", async () => {
    const userId = await created("contact", { email: "a@x.com" });

    const baseUrl = process.env["TEST_DATABASE_URL"];
    if (!baseUrl) throw new Error("Missing required env var: TEST_DATABASE_URL");
    const testDbUrl = new URL(baseUrl);
    testDbUrl.pathname = `/${stage.testDb.dbName}`;
    const pgKms = new PgKmsAdapter({
      databaseUrl: testDbUrl.href,
      platformKek: randomBytes(32).toString("base64"),
      maxConnections: 1,
    });
    const keyCount = async () =>
      (await stage.sql<{ n: number }>("SELECT count(*)::int AS n FROM kumiko_subject_keys"))[0]?.n;
    const userKey = () => pgKms.getKey({ kind: "user", userId }, { requestId: "test" });
    try {
      // health() creates kumiko_subject_keys lazily, so the counts below see a real table.
      await pgKms.health();
      configurePiiSubjectKms(pgKms);

      expect(await keyCount()).toBe(0);
      const dry = await backfill({ dryRun: true });
      expect(dry).toMatchObject({ failures: [], encryptedFields: 1 });
      expect(await keyCount()).toBe(0);
      await expect(userKey()).rejects.toThrow(KeyNotFoundError);

      // Proves the adapter does create rows on this path.
      expect((await backfill()).encryptedFields).toBe(1);
      expect(await keyCount()).toBe(1);
      await expect(userKey()).resolves.toBeInstanceOf(Buffer);
    } finally {
      await pgKms.close();
    }
  });

  test("small batchSize pages through the estate completely", async () => {
    for (let i = 0; i < 5; i++) await created("contact", { email: `${i}@x.com` });
    armKms();
    expect(await backfill({ batchSize: 2 })).toMatchObject({ scannedEvents: 5, updatedEvents: 5 });
  });

  test("applyEntityEvent (rebuild) then materializes ciphertext + blind index", async () => {
    const id = await created("contact", { email: "login@x.com" });
    armKms();
    configureBlindIndexKey(Buffer.alloc(32, 5).toString("base64"));
    await backfill();

    const [event] = await stage.load(id);
    if (!event) throw new Error("missing created event");
    const writer = withExecutorManagedWrites(stage.db);
    await applyEntityEvent(event, contactTable, contactEntity, writer);

    const row = await fetchOne(stage.db, contactTable, { id });
    expect(isPiiCiphertext(row?.["email"])).toBe(true);
    const [raw] = await stage.sql<Fields>(
      `SELECT "email_bidx" FROM "${contactTable.tableName}" WHERE "id" = $1`,
      [id],
    );
    expect(raw?.["email_bidx"]).toStartWith("kumiko-bidx:v1:");
  });

  test("throws without a configured KMS", async () => {
    await expect(backfill()).rejects.toThrow(/requires a configured subject KMS/);
  });

  // Bun.SQL double encoding once left a jsonb string scalar; the typed read path re-parses it,
  // only raw SQL consumers (GDPR exports, MSP replays) saw it.
  test("UPDATE writes payload as a jsonb object, not a double-encoded string", async () => {
    await created("contact", { email: "raw@x.com" });
    armKms();
    expect((await backfill()).updatedEvents).toBe(1);
    const rows = await stage.sql("SELECT jsonb_typeof(payload) AS type FROM kumiko_events");
    expect([...rows]).toEqual([{ type: "object" }]);
  });
});

describe("backfillEventPiiEncryption: record subject", () => {
  // Exact prefix: the entity segment must be the registry name forget-subject resolves, otherwise
  // record-forget could not reach the ciphertext.
  const recordPrefix = (id: string) => keyedUnder.record("survey", id);

  test("encrypts a lifecycle payload under record:<entity>:<id>, not user:<id>", async () => {
    const id = await created("survey", { answer: "plaintext answer" });
    armKms();
    // The row's own id is always on the event, so no owner fallback is used.
    expect(await backfill()).toMatchObject({
      failures: [],
      updatedEvents: 1,
      encryptedFields: 1,
      ownerFromProjection: 0,
      erasedUnresolvable: 0,
    });
    expect(await fieldOf(id, "answer")).toStartWith(recordPrefix(id));
  });

  test("encrypts changes+previous on an update the same way", async () => {
    const id = await created("survey", { answer: "first" });
    await updated(id, "survey", { answer: "second" }, { id, answer: "first" });
    armKms();
    expect(await backfill()).toMatchObject({ failures: [], updatedEvents: 2 });
    expect(await fieldOf(id, "answer", 1, "changes")).toStartWith(recordPrefix(id));
    expect(await fieldOf(id, "answer", 1, "previous")).toStartWith(recordPrefix(id));
  });

  test("idempotent: a second run touches nothing", async () => {
    await created("survey", { answer: "once" });
    armKms();
    expect((await backfill()).updatedEvents).toBe(1);
    expect(await backfill()).toMatchObject({ failures: [], updatedEvents: 0 });
  });
});

// Diverging subject keys would let an Art. 17 erase of one leave the other path's text readable.
describe("backfillEventPiiEncryption: catalog subject kinds match live append", () => {
  const { tenantNote, selfNote } = signalsFeature.exports;

  test.each([
    ["user", "ping", mailerFeature.exports.ping, () => keyedUnder.user("u-42")],
    ["tenant", "signal", tenantNote, () => keyedUnder.tenant(tenantA)],
    ["self (record)", "signal", selfNote, (id: string) => keyedUnder.record("signal", id)],
  ])("%s subject: both encrypt under the same subject key", async (_name, kind, type, prefix) => {
    const [field, owner] = kind === "ping" ? ["address", { targetId: "u-42" }] : ["note", {}];
    const legacyId = await catalogEvent(kind, type, { ...owner, [field]: "pre-kms" });
    armKms();
    const liveId = await catalogEvent(kind, type, { ...owner, [field]: "live" });
    await backfill();

    expect(await fieldOf(legacyId, field)).toStartWith(prefix(legacyId));
    expect(await fieldOf(liveId, field)).toStartWith(prefix(liveId));
  });
});
