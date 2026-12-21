// Blind-index end-to-end: create/update write the bidx column
// (never the event log), equality lookups match both encrypted and
// plaintext legacy rows through the OR rewrite, rebuild recomputes bidx from
// the ciphertext (erased → NULL), and the forget sweep nulls it immediately.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  seedRow,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  computeBlindIndex,
  configureBlindIndexKey,
  configurePiiSubjectKms,
  decodeBlindIndexKey,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  subjectIdToKey,
} from "../../crypto/index.ts";
import { defineFeature } from "../../engine/define-feature.ts";
import { createEntity, createTextField } from "../../engine/factories.ts";
import { createRegistry } from "../../engine/registry.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { createProjectionStateTable } from "../../pipeline/projection-state.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { nullBlindIndexesForSubject, subjectRowExistsInTenant } from "../blind-index-cleanup.ts";
import { createEventStoreExecutor } from "../event-store-executor.ts";
import { withEsMaintenance } from "../queries/es-maintenance.ts";
import { asRawClient, fetchOne, selectMany } from "../query.ts";
import { buildEntityTable } from "../table-builder.ts";
import { createTenantDb, type TenantDb } from "../tenant-db.ts";

const TEST_KEY_B64 = Buffer.alloc(32, 7).toString("base64");
const TEST_KEY = decodeBlindIndexKey(TEST_KEY_B64);

const personEntity = createEntity({
  name: "person",
  table: "read_bidx_persons",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "exact" }),
    firstName: createTextField({ personal: false, reason: "test_fixture" }),
  },
});
const personFeature = defineFeature("bidxtest", (r) => {
  r.entity(personEntity);
});
const personTable = buildEntityTable(personEntity);

// Lookupable entity whose read table is deliberately never created — used to
// prove the forget sweep skips missing relations.
const ghostEntity = createEntity({
  name: "ghost",
  table: "read_bidx_ghosts_missing",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "exact" }),
  },
});
const ghostFeature = defineFeature("bidxghost", (r) => {
  r.entity(ghostEntity);
});

// Migrated table that predates the `phone` lookupable field: `phone` and
// `phone_bidx` are physically missing (feature version without migration).
const driftEntity = createEntity({
  name: "drift",
  table: "read_bidx_drift",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "exact" }),
    phone: createTextField({ personal: "self", find: "exact" }),
  },
});
const driftFeature = defineFeature("bidxdrift", (r) => {
  r.entity(driftEntity);
});

// Self-PII entity with a serial id: a uuid subject id can never match it, and
// probing it would throw "invalid input syntax for type integer".
const serialEntity = createEntity({
  name: "serialrow",
  table: "read_bidx_serial",
  idType: "serial",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "exact" }),
  },
});
const serialFeature = defineFeature("bidxserial", (r) => {
  r.entity(serialEntity);
});

let testDb: TestDb;
let tdb: TenantDb;
let kms: InMemoryKmsAdapter;
const adminUser = TestUsers.admin;

beforeAll(async () => {
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, personEntity, "person");
  await createProjectionStateTable(testDb.db);
  await unsafeCreateEntityTable(testDb.db, serialEntity, "serialrow");
  await asRawClient(testDb.db).unsafe(
    `CREATE TABLE IF NOT EXISTS read_bidx_drift (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, email text, email_bidx text)`,
  );
  tdb = createTenantDb({ db: testDb.db, tenantId: adminUser.tenantId });
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, read_bidx_persons, kumiko_projections RESTART IDENTITY CASCADE`,
    ),
  );
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
  configureBlindIndexKey(TEST_KEY_B64);
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

const crud = createEventStoreExecutor(personTable, personEntity, { entityName: "person" });

async function rawRow(id: string): Promise<Record<string, unknown>> {
  const rows = await asRawClient(testDb.db).unsafe<Record<string, unknown>>(
    `SELECT * FROM read_bidx_persons WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error(`no row for ${id}`);
  return row;
}

describe("blind-index write path", () => {
  test("create: bidx in the row, ciphertext in the email column, NOTHING in the event", async () => {
    const created = await crud.create({ email: "marc@example.com" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");

    const row = await rawRow(String(created.data.id));
    expect(row["email_bidx"]).toBe(computeBlindIndex(TEST_KEY, "marc@example.com"));
    expect(isPiiCiphertext(row["email"])).toBe(true);

    // Executor response: plaintext email, no bidx leak.
    expect(created.data.data["email"]).toBe("marc@example.com");
    expect("emailBidx" in created.data.data).toBe(false);

    const events = await asRawClient(testDb.db).unsafe<{ payload: unknown }>(
      `SELECT payload FROM kumiko_events WHERE aggregate_id = $1`,
      [String(created.data.id)],
    );
    const payloadText = JSON.stringify(events.map((e) => e.payload));
    expect(payloadText).not.toContain("bidx");
  });

  test("update recomputes bidx for the changed field", async () => {
    const created = await crud.create({ email: "old@example.com" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    await crud.update(
      { id: created.data.id, version: 1, changes: { email: "new@example.com" } },
      adminUser,
      tdb,
    );
    const row = await rawRow(String(created.data.id));
    expect(row["email_bidx"]).toBe(computeBlindIndex(TEST_KEY, "new@example.com"));
  });
});

describe("blind-index lookup (OR-rewrite)", () => {
  test("fetchOne by plaintext email finds the encrypted row", async () => {
    const created = await crud.create({ email: "marc@example.com" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");

    const hit = await fetchOne<Record<string, unknown>>(tdb, personTable, {
      email: "marc@example.com",
    });
    expect(hit).toBeDefined();
    expect(hit?.["id"]).toBe(created.data.id);
    // Read-Strip: bidx nie am Caller.
    expect(hit && "emailBidx" in hit).toBe(false);
    expect(hit && "email_bidx" in hit).toBe(false);

    expect(await fetchOne(tdb, personTable, { email: "other@example.com" })).toBeUndefined();
  });

  test("plaintext legacy row (written pre-rollout) still matches the same query", async () => {
    // Rollout-Zustand VOR KMS+Key: Klartext-Row, bidx NULL.
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
    const legacy = await crud.create({ email: "legacy@example.com" }, adminUser, tdb);
    if (!legacy.isSuccess) throw new Error("create failed");
    const legacyRow = await rawRow(String(legacy.data.id));
    expect(legacyRow["email"]).toBe("legacy@example.com");
    expect(legacyRow["email_bidx"]).toBeNull();

    // After rollout: the same query matches through the plaintext arm.
    configurePiiSubjectKms(kms);
    configureBlindIndexKey(TEST_KEY_B64);
    const hit = await fetchOne<Record<string, unknown>>(tdb, personTable, {
      email: "legacy@example.com",
    });
    expect(hit?.["id"]).toBe(legacy.data.id);
  });

  async function createPerson(email: string) {
    const created = await crud.create({ email }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    return created.data.id;
  }

  async function idsMatching(where: Parameters<typeof selectMany>[2]) {
    const rows = await selectMany<Record<string, unknown>>(tdb, personTable, where);
    return rows.map((row) => String(row["id"])).sort();
  }

  test("selectMany with a list of plaintext emails finds the encrypted rows", async () => {
    const first = await createPerson("first@example.com");
    const second = await createPerson("second@example.com");
    await createPerson("third@example.com");
    const wanted = ["first@example.com", "second@example.com"];
    const expected = [String(first), String(second)].sort();

    expect(await idsMatching({ email: { in: wanted } })).toEqual(expected);
    expect(await idsMatching({ email: wanted })).toEqual(expected);
  });

  test("a list matches encrypted and plaintext legacy rows together", async () => {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
    const legacy = await createPerson("legacy@example.com");
    configurePiiSubjectKms(kms);
    configureBlindIndexKey(TEST_KEY_B64);
    const encrypted = await createPerson("new@example.com");

    expect(await idsMatching({ email: ["legacy@example.com", "new@example.com"] })).toEqual(
      [String(legacy), String(encrypted)].sort(),
    );
  });

  async function seedLegacyAndEncrypted() {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
    const legacy = await createPerson("legacy@example.com");
    configurePiiSubjectKms(kms);
    configureBlindIndexKey(TEST_KEY_B64);
    const excluded = await createPerson("excluded@example.com");
    const kept = await createPerson("kept@example.com");
    return { legacy: String(legacy), excluded: String(excluded), kept: String(kept) };
  }

  test("ne leaves out the encrypted row with that email and keeps legacy rows", async () => {
    const ids = await seedLegacyAndEncrypted();

    expect(await idsMatching({ email: { ne: "excluded@example.com" } })).toEqual(
      [ids.legacy, ids.kept].sort(),
    );
    expect(await idsMatching({ email: { ne: "legacy@example.com" } })).toEqual(
      [ids.excluded, ids.kept].sort(),
    );
  });

  test("notIn leaves out the encrypted rows with those emails and keeps legacy rows", async () => {
    const ids = await seedLegacyAndEncrypted();

    expect(await idsMatching({ email: { notIn: ["excluded@example.com"] } })).toEqual(
      [ids.legacy, ids.kept].sort(),
    );
    expect(
      await idsMatching({ email: { notIn: ["legacy@example.com", "excluded@example.com"] } }),
    ).toEqual([ids.kept]);
  });

  test("list filter eq matches the encrypted row and strips bidx", async () => {
    const created = await crud.create(
      { email: "marc@example.com", firstName: "Marc" },
      adminUser,
      tdb,
    );
    if (!created.isSuccess) throw new Error("create failed");

    const page = await crud.list(
      { filter: { field: "email", op: "eq", value: "marc@example.com" } },
      adminUser,
      tdb,
    );
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]?.["email"]).toBe("marc@example.com");
    expect(page.rows[0] && "emailBidx" in page.rows[0]).toBe(false);

    const miss = await crud.list(
      { filter: { field: "email", op: "eq", value: "nobody@example.com" } },
      adminUser,
      tdb,
    );
    expect(miss.rows).toHaveLength(0);
  });
});

describe("blind-index rebuild + forget", () => {
  const implicitName = "bidxtest:projection:person-entity";

  test("rebuild recomputes bidx from ciphertext (identical to live)", async () => {
    const created = await crud.create({ email: "marc@example.com" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    const liveBidx = (await rawRow(String(created.data.id)))["email_bidx"];

    const registry = createRegistry([personFeature]);
    expect(registry.getAllProjections().has(implicitName)).toBe(true);
    await rebuildProjection(implicitName, { db: testDb.db, registry });

    const rebuilt = await rawRow(String(created.data.id));
    expect(rebuilt["email_bidx"]).toBe(liveBidx);
    expect(rebuilt["email_bidx"]).toBe(computeBlindIndex(TEST_KEY, "marc@example.com"));
  });

  test("erased subject → rebuild sets bidx NULL, lookup stops matching", async () => {
    const created = await crud.create({ email: "marc@example.com" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");

    await kms.eraseKey({ kind: "user", userId: String(created.data.id) });

    const registry = createRegistry([personFeature]);
    await rebuildProjection(implicitName, { db: testDb.db, registry });

    const rebuilt = await rawRow(String(created.data.id));
    expect(rebuilt["email_bidx"]).toBeNull();
    expect(await fetchOne(tdb, personTable, { email: "marc@example.com" })).toBeUndefined();
  });

  test("erased subject → column drift excludes bidx from counting", async () => {
    // Pre-swap, live still holds the OLD bidx hash while the shadow already
    // computed NULL for the erased subject — a real live-vs-shadow divergence,
    // but the exact legitimate class countColumnDrift is designed to ignore.
    const created = await crud.create({ email: "marc@example.com" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");

    await kms.eraseKey({ kind: "user", userId: String(created.data.id) });

    const registry = createRegistry([personFeature]);
    const result = await rebuildProjection(implicitName, { db: testDb.db, registry });

    expect(result.columnDriftCount).toBe(0);
    expect((await rawRow(String(created.data.id)))["email_bidx"]).toBeNull();
  });

  test("nullBlindIndexesForSubject nulls bidx immediately (no rebuild needed)", async () => {
    const created = await crud.create({ email: "marc@example.com" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    expect((await rawRow(String(created.data.id)))["email_bidx"]).not.toBeNull();

    await kms.eraseKey({ kind: "user", userId: String(created.data.id) });
    const registry = createRegistry([personFeature]);
    await nullBlindIndexesForSubject(
      testDb.db,
      registry.features,
      subjectIdToKey({ kind: "user", userId: String(created.data.id) }),
    );

    expect((await rawRow(String(created.data.id)))["email_bidx"]).toBeNull();
    expect(await fetchOne(tdb, personTable, { email: "marc@example.com" })).toBeUndefined();
  });

  test("nullBlindIndexesForSubject skips missing projection tables", async () => {
    const created = await crud.create({ email: "marc@example.com" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    expect((await rawRow(String(created.data.id)))["email_bidx"]).not.toBeNull();

    await kms.eraseKey({ kind: "user", userId: String(created.data.id) });
    // Registry includes a lookupable ghost whose table was never migrated —
    // pre-fix this UPDATE threw after eraseKey and left bidx linkable.
    const registry = createRegistry([personFeature, ghostFeature]);
    await expect(
      nullBlindIndexesForSubject(
        testDb.db,
        registry.features,
        subjectIdToKey({ kind: "user", userId: String(created.data.id) }),
      ),
    ).resolves.toBeUndefined();

    expect((await rawRow(String(created.data.id)))["email_bidx"]).toBeNull();
  });

  test("nullBlindIndexesForSubject skips lookupable fields whose columns are missing", async () => {
    const created = await crud.create({ email: "marc@example.com" }, adminUser, tdb);
    if (!created.isSuccess) throw new Error("create failed");
    const subjectId = String(created.data.id);
    await seedRow(
      testDb.db,
      buildEntityTable(driftEntity),
      {
        id: subjectId,
        tenantId: adminUser.tenantId,
        email: `kumiko-pii:v1:user:${subjectId}:x`,
        emailBidx: "h",
      },
      { projectionOnly: "second self-PII row on the person's id; that aggregate id is taken" },
    );
    await kms.eraseKey({ kind: "user", userId: subjectId });

    const registry = createRegistry([personFeature, driftFeature]);
    await nullBlindIndexesForSubject(
      testDb.db,
      registry.features,
      subjectIdToKey({ kind: "user", userId: subjectId }),
    );

    const driftRows = await asRawClient(testDb.db).unsafe<Record<string, unknown>>(
      `SELECT email_bidx FROM read_bidx_drift WHERE id = $1`,
      [subjectId],
    );
    expect(driftRows[0]?.["email_bidx"]).toBeNull();
    expect((await rawRow(subjectId))["email_bidx"]).toBeNull();
  });

  test("subjectRowExistsInTenant ignores serial-id self-PII entities instead of throwing", async () => {
    const registry = createRegistry([serialFeature]);
    await expect(
      subjectRowExistsInTenant(
        testDb.db,
        registry.features,
        "11111111-1111-4111-8111-111111111111",
        adminUser.tenantId,
      ),
    ).resolves.toBe(false);
  });
});
