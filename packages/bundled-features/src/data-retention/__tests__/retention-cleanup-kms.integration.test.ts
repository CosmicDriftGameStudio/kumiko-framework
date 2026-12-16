// hardDelete must crypto-shred the purged row's own
// KMS subject key AFTER the forget, mirroring run-forget-cleanup.ts:477-503's
// forget → eraseKey → nullBlindIndexesForSubject ordering. Only recordOwned
// and self-pii subjects belong to the row being deleted; a userOwned field's
// subject is the REFERENCED user, whose key may still protect that user's
// other live rows elsewhere — hardDelete of one row must never erase it.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  KeyErasedError,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  asRawClient,
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  eventsTable,
  runSeedWritesAt,
  SEED_MODE_ENV,
  snapshotsTable,
} from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  resetPiiSubjectKmsForTests,
  seedRowViaEventStore,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  resetEventStore,
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { decryptStoredPii } from "../../shared/index.ts";
import { createDataRetentionFeature, tenantRetentionOverrideEntity } from "../feature.ts";
import { runRetentionCleanup } from "../run-retention-cleanup.ts";

// Entity A: `personal: { of: "id" }` → recordOwned — the row IS its own
// subject. hardDelete must erase this key.
const recordOwnedEntity = createEntity({
  name: "c9-record-owned",
  table: "read_c9_record_owned",
  fields: {
    note: createTextField({ required: true, personal: { of: "id" }, find: "none" }),
  },
  retention: { keepFor: "30d", strategy: "hardDelete" },
});

// Entity B: `personal: { of: "ownerUserId" }` → userOwned — the subject is
// the REFERENCED user, not this row. hardDelete of this row must NEVER
// erase the owner's key (they may own other, still-live rows).
const userOwnedEntity = createEntity({
  name: "c9-user-owned",
  table: "read_c9_user_owned",
  fields: {
    ownerUserId: createTextField({
      required: true,
      personal: false,
      reason: "technical_reference",
    }),
    note: createTextField({ required: true, personal: { of: "ownerUserId" }, find: "none" }),
  },
  retention: { keepFor: "30d", strategy: "hardDelete" },
});

// Entity C: whenAbsent "self" → an ownerless row is keyed on itself (erased by
// hardDelete), a row with an owner sits under the owner's key (left alone).
const selfFallbackEntity = createEntity({
  name: "c9-self-fallback",
  table: "read_c9_self_fallback",
  fields: {
    ownerUserId: createTextField({ personal: "ref" }),
    note: createTextField({
      personal: { of: "ownerUserId", whenAbsent: "self" },
      find: "none",
    }),
  },
  retention: { keepFor: "30d", strategy: "hardDelete" },
});

// Entity D: anonymize strategy over an encrypted PII field. The stored value is ciphertext, so the
// "already anonymized" diff must compare the decrypted value.
const anonPiiEntity = createEntity({
  name: "c9-anon-pii",
  table: "read_c9_anon_pii",
  fields: {
    note: {
      ...createTextField({ required: true, personal: { of: "id" }, find: "none" }),
      anonymize: () => "[ANONYMIZED]",
    },
  },
  retention: { keepFor: "30d", strategy: "anonymize" },
});
const anonPiiTable = buildEntityTable(anonPiiEntity);
const anonPiiExecutor = createEventStoreExecutor(anonPiiTable, anonPiiEntity, {
  entityName: "c9-anon-pii",
});

const blockDeleteAnonEntity = createEntity({
  name: "c9-block-anon",
  table: "read_c9_block_anon",
  fields: {
    note: {
      ...createTextField({ required: true, personal: { of: "id" }, find: "none" }),
      anonymize: () => "[ANONYMIZED]",
    },
    amount: createTextField({ personal: false, reason: "technical_reference" }),
  },
  retention: { keepFor: "30d", strategy: "blockDelete" },
});

// A second record-keyed field without anonymize shares the row key, so erasing it would wipe memo.
const memoWithoutAnonymizeEntity = createEntity({
  name: "c9-anon-memo",
  table: "read_c9_anon_memo",
  fields: {
    note: {
      ...createTextField({ required: true, personal: { of: "id" }, find: "none" }),
      anonymize: () => "[ANONYMIZED]",
    },
    memo: createTextField({ personal: { of: "id" }, find: "none" }),
  },
  retention: { keepFor: "30d", strategy: "anonymize" },
});

const anonWithOwnerEntity = createEntity({
  name: "c9-anon-owner",
  table: "read_c9_anon_owner",
  fields: {
    ownerUserId: createTextField({ personal: false, reason: "technical_reference" }),
    note: {
      ...createTextField({ required: true, personal: { of: "id" }, find: "none" }),
      anonymize: () => "[ANONYMIZED]",
    },
    ownerNote: {
      ...createTextField({ personal: { of: "ownerUserId" }, find: "none" }),
      anonymize: () => "[ANONYMIZED]",
    },
  },
  retention: { keepFor: "30d", strategy: "anonymize" },
});

// personal: "self" is keyed on user:<rowId>, which may protect data elsewhere: never destroyed here.
const anonSelfEntity = createEntity({
  name: "c9-anon-self",
  table: "read_c9_anon_self",
  fields: {
    email: {
      ...createTextField({ personal: "self", find: "none" }),
      anonymize: () => "[ANONYMIZED]",
    },
  },
  retention: { keepFor: "30d", strategy: "anonymize" },
});

// label stays plaintext and is writable after the anonymization.
const anonPlainEntity = createEntity({
  name: "c9-anon-plain",
  table: "read_c9_anon_plain",
  fields: {
    note: {
      ...createTextField({ required: true, personal: { of: "id" }, find: "none" }),
      anonymize: () => "[ANONYMIZED]",
    },
    label: {
      ...createTextField({ personal: false, reason: "technical_reference" }),
      anonymize: () => "[ANONYMIZED]",
    },
  },
  retention: { keepFor: "30d", strategy: "anonymize" },
});

// The period runs from the deletion: rows in use never expire, deleted ones do.
const deletedRowEntity = createEntity({
  name: "c9-deleted-row",
  table: "read_c9_deleted_row",
  softDelete: true,
  fields: {
    note: {
      ...createTextField({ personal: { of: "id" }, find: "none" }),
      anonymize: () => null,
    },
  },
  retention: { keepFor: "30d", strategy: "blockDelete", reference: "deletedAt" },
});

class EraseThenFailKms extends InMemoryKmsAdapter {
  failNextErase = false;

  override async eraseKey(...args: Parameters<InMemoryKmsAdapter["eraseKey"]>): Promise<void> {
    await super.eraseKey(...args);
    if (this.failNextErase) {
      this.failNextErase = false;
      throw new Error("kms connection lost after the erase");
    }
  }
}

class UnreachableKms extends InMemoryKmsAdapter {
  override async eraseKey(): Promise<void> {
    throw new Error("kms unreachable");
  }
}

const c9Feature = defineFeature("c9-retention-kms-fixtures", (r) => {
  r.entity(anonPiiEntity);
  r.entity(blockDeleteAnonEntity);
  r.entity(memoWithoutAnonymizeEntity);
  r.entity(anonWithOwnerEntity);
  r.entity(anonSelfEntity);
  r.entity(anonPlainEntity);
  r.entity(deletedRowEntity);
  r.entity(selfFallbackEntity);
  r.entity(recordOwnedEntity);
  r.entity(userOwnedEntity);
  r.writeHandler({
    name: "take-snapshot",
    schema: z.object({ id: z.string(), note: z.string() }),
    handler: async (event, ctx) => {
      await ctx.events.snapshot({
        aggregateId: event.payload.id,
        aggregateType: "c9-anon-pii",
        version: 1,
        state: { note: event.payload.note },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["TenantAdmin"] },
  });
  r.writeHandler({
    name: "take-record-owned-snapshot",
    schema: z.object({ id: z.string() }),
    handler: async (event, ctx) => {
      await ctx.events.snapshot({
        aggregateId: event.payload.id,
        aggregateType: "c9-record-owned",
        version: 1,
        state: { note: "pii" },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["TenantAdmin"] },
  });
});

let stack: TestStack;
let kms: InMemoryKmsAdapter;
let now: ReturnType<ReturnType<typeof getTemporal>["Now"]["instant"]>;
let pastIso: string;

beforeAll(async () => {
  stack = await setupTestStack({ features: [createDataRetentionFeature(), c9Feature] });
  for (const e of [
    tenantRetentionOverrideEntity,
    recordOwnedEntity,
    userOwnedEntity,
    selfFallbackEntity,
    anonPiiEntity,
    blockDeleteAnonEntity,
    memoWithoutAnonymizeEntity,
    anonWithOwnerEntity,
    anonSelfEntity,
    anonPlainEntity,
    deletedRowEntity,
  ]) {
    await unsafeCreateEntityTable(stack.db, e);
  }
  now = getTemporal().Now.instant();
  pastIso = now.subtract({ hours: 60 * 24 }).toString(); // 60 days old, past the cutoff
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetEventStore(stack, [
    "read_c9_record_owned",
    "read_c9_user_owned",
    "read_c9_self_fallback",
    "read_c9_anon_pii",
    "read_c9_block_anon",
    "read_c9_anon_memo",
    "read_c9_anon_owner",
    "read_c9_anon_self",
    "read_c9_anon_plain",
    "read_c9_deleted_row",
  ]);
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
});

// The create event is back-dated so the row lands past the cutoff; encrypting its note creates the
// subject key (getOrCreateDek), so eraseKey's effect is observable via getKey.
async function seedExpiredRow(
  entity: Parameters<typeof buildEntityTable>[0],
  values: Readonly<Record<string, unknown>>,
  insertedAtIso: string,
): Promise<string> {
  const id = crypto.randomUUID();
  await withEnv({ [SEED_MODE_ENV]: "1" }, () =>
    runSeedWritesAt(getTemporal().Instant.from(insertedAtIso), () =>
      seedRowViaEventStore(stack.db, buildEntityTable(entity), { id, ...values }),
    ),
  );
  return id;
}

function seedRecordOwned(tenantId: string, insertedAtIso: string): Promise<string> {
  return seedExpiredRow(recordOwnedEntity, { tenantId, note: "pii" }, insertedAtIso);
}

function seedUserOwned(
  tenantId: string,
  ownerUserId: string,
  insertedAtIso: string,
): Promise<string> {
  return seedExpiredRow(userOwnedEntity, { tenantId, ownerUserId, note: "pii" }, insertedAtIso);
}

describe("runRetentionCleanup :: anonymize over encrypted PII", () => {
  const tenantId = testTenantId(9);

  async function createEncryptedRow(): Promise<string> {
    const result = await anonPiiExecutor.create(
      { note: "secret" },
      createSystemUser(tenantId),
      createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test writes an encrypted row of an explicit tenant",
      }),
    );
    if (!result.isSuccess) throw new Error(`create failed: ${result.error.code}`);
    return String(result.data["id"]);
  }

  async function anonymizeEventCount(): Promise<number> {
    const events = await selectMany(stack.db, eventsTable, { aggregateType: "c9-anon-pii" });
    return events.length;
  }

  // The rows are fresh, so the cleanup runs 60 days ahead to put them past the cutoff.
  const runCleanup = () =>
    runRetentionCleanup({
      db: stack.db,
      registry: stack.registry,
      tenantId,
      preloadedTenantPreset: null,
      now: now.add({ hours: 60 * 24 }),
    });

  test("a second run appends no anonymize event for an already anonymized encrypted field", async () => {
    await createEncryptedRow();

    expect((await runCleanup()).anonymized).toBe(1);
    const eventsAfterFirst = await anonymizeEventCount();
    expect((await runCleanup()).anonymized).toBe(0);
    expect(await anonymizeEventCount()).toBe(eventsAfterFirst);
  });

  test("a row whose subject key was erased counts as anonymized and appends no event", async () => {
    const rowId = await createEncryptedRow();
    await kms.eraseKey({ kind: "record", entity: "c9-anon-pii", id: rowId });
    const eventsBefore = await anonymizeEventCount();

    expect((await runCleanup()).anonymized).toBe(0);
    expect(await anonymizeEventCount()).toBe(eventsBefore);
  });
});

describe("runRetentionCleanup :: anonymize crypto-shredding of the row's own key", () => {
  const tenantId = testTenantId(9);
  const runCleanup = () =>
    runRetentionCleanup({
      db: stack.db,
      registry: stack.registry,
      tenantId,
      preloadedTenantPreset: null,
      now: now.add({ hours: 60 * 24 }),
    });

  async function createRow(
    entity: Parameters<typeof buildEntityTable>[0],
    data: Record<string, unknown>,
  ): Promise<string> {
    const result = await createEventStoreExecutor(buildEntityTable(entity), entity, {
      entityName: entity.name,
    }).create(
      data,
      createSystemUser(tenantId),
      createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test writes an encrypted row of an explicit tenant",
      }),
    );
    if (!result.isSuccess) throw new Error(`create failed: ${result.error.code}`);
    return String(result.data["id"]);
  }

  async function eventCount(entityName: string): Promise<number> {
    return (await selectMany(stack.db, eventsTable, { aggregateType: entityName })).length;
  }

  async function createdEventNote(entityName: string, field: string): Promise<string> {
    const events = await selectMany<{ payload: Record<string, unknown>; version: number }>(
      stack.db,
      eventsTable,
      { aggregateType: entityName, version: 1 },
    );
    const value = events[0]?.payload[field];
    if (typeof value !== "string" || !isPiiCiphertext(value)) {
      throw new Error(`expected ciphertext in the create event, got ${JSON.stringify(value)}`);
    }
    return value;
  }

  for (const [strategy, entity] of [
    ["anonymize", anonPiiEntity],
    ["blockDelete", blockDeleteAnonEntity],
  ] as const) {
    test(`${strategy}: the old event is unreadable, the row keeps its other fields, a rerun is silent`, async () => {
      const rowId = await createRow(
        entity,
        entity === blockDeleteAnonEntity ? { note: "secret", amount: "42.00" } : { note: "secret" },
      );
      const before = await createdEventNote(entity.name, "note");
      expect(await decryptStoredPii(before, "note", "test")).toBe("secret");

      expect((await runCleanup()).anonymized).toBe(1);

      await expect(kms.getKey({ kind: "record", entity: entity.name, id: rowId })).rejects.toThrow(
        KeyErasedError,
      );
      expect(await decryptStoredPii(before, "note", "test")).toBe(PII_ERASED_SENTINEL);
      const table = entity === blockDeleteAnonEntity ? "read_c9_block_anon" : "read_c9_anon_pii";
      const stored = await asRawClient(stack.db).unsafe(`SELECT note FROM ${table} WHERE id = $1`, [
        rowId,
      ]);
      // The replacement value sits under the destroyed key too, so it reads back as erased.
      expect(await decryptStoredPii(String(propertyOf(stored[0], "note")), "note", "test")).toBe(
        PII_ERASED_SENTINEL,
      );
      if (entity === blockDeleteAnonEntity) {
        const rows = await asRawClient(stack.db).unsafe(
          `SELECT amount FROM read_c9_block_anon WHERE id = $1`,
          [rowId],
        );
        expect(propertyOf(rows[0], "amount")).toBe("42.00");
      }

      const eventsAfterFirst = await eventCount(entity.name);
      expect((await runCleanup()).anonymized).toBe(0);
      expect(await eventCount(entity.name)).toBe(eventsAfterFirst);
    });
  }

  test("a soft-deleted row is blanked, loses its key and stays deleted, a row in use keeps both", async () => {
    const table = buildEntityTable(deletedRowEntity);
    const deletedId = await createRow(deletedRowEntity, { note: "secret" });
    const usedId = await createRow(deletedRowEntity, { note: "still needed" });
    const deleted = await createEventStoreExecutor(table, deletedRowEntity, {
      entityName: deletedRowEntity.name,
    }).delete(
      { id: deletedId },
      createSystemUser(tenantId),
      createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test soft-deletes a row of an explicit tenant",
      }),
    );
    expect(deleted.isSuccess).toBe(true);

    expect((await runCleanup()).anonymized).toBe(1);

    const [deletedRow] = await selectMany(stack.db, table, { id: deletedId });
    expect(deletedRow).toMatchObject({ note: null, isDeleted: true });
    await expect(
      kms.getKey({ kind: "record", entity: deletedRowEntity.name, id: deletedId }),
    ).rejects.toThrow(KeyErasedError);
    await expect(
      kms.getKey({ kind: "record", entity: deletedRowEntity.name, id: usedId }),
    ).resolves.toBeInstanceOf(Buffer);
    expect((await runCleanup()).anonymized).toBe(0);
  });

  test("a projection rebuild after the shredding completes", async () => {
    await createRow(anonPiiEntity, { note: "secret" });
    await runCleanup();
    const projection = [...stack.registry.getAllProjections().values()].find(
      (candidate) => candidate.isImplicit === true && candidate.source === anonPiiEntity.name,
    );
    if (!projection) throw new Error("implicit projection of c9-anon-pii not found");

    await rebuildProjection(projection.name, { db: stack.db, registry: stack.registry });

    const rows = await asRawClient(stack.db).unsafe(`SELECT id FROM read_c9_anon_pii`, []);
    expect(rows).toHaveLength(1);
  });

  test("a record-keyed field without anonymize keeps the key and is reported", async () => {
    const rowId = await createRow(memoWithoutAnonymizeEntity, { note: "secret", memo: "keep me" });

    const result = await runCleanup();

    expect(result.anonymized).toBe(1);
    expect(result.skipped).toContainEqual({
      entityName: memoWithoutAnonymizeEntity.name,
      reason: "record_key_field_without_anonymize",
    });
    await expect(
      kms.getKey({ kind: "record", entity: memoWithoutAnonymizeEntity.name, id: rowId }),
    ).resolves.toBeInstanceOf(Buffer);
  });

  test("a personal: self field never destroys the user key of the row id", async () => {
    const rowId = await createRow(anonSelfEntity, { email: "a@example.com" });
    await expect(kms.getKey({ kind: "user", userId: rowId })).resolves.toBeInstanceOf(Buffer);

    expect((await runCleanup()).anonymized).toBe(1);

    await expect(kms.getKey({ kind: "user", userId: rowId })).resolves.toBeInstanceOf(Buffer);
  });

  test("a plaintext field changed after the anonymization is anonymized without touching the erased field", async () => {
    const rowId = await createRow(anonPlainEntity, { note: "secret", label: "first" });
    expect((await runCleanup()).anonymized).toBe(1);

    const changed = await createEventStoreExecutor(
      buildEntityTable(anonPlainEntity),
      anonPlainEntity,
      { entityName: anonPlainEntity.name },
    ).update(
      { id: rowId, changes: { label: "changed again" } },
      createSystemUser(tenantId),
      createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test rewrites a plaintext field of an explicit tenant",
      }),
      { skipOptimisticLock: true },
    );
    expect(changed.isSuccess).toBe(true);

    expect((await runCleanup()).anonymized).toBe(1);
    const rows = await asRawClient(stack.db).unsafe(
      `SELECT label FROM read_c9_anon_plain WHERE id = $1`,
      [rowId],
    );
    expect(propertyOf(rows[0], "label")).toBe("[ANONYMIZED]");
  });

  test("a failure after the key erase leaves the row for the next run and does not stop the others", async () => {
    const flaky = new EraseThenFailKms();
    configurePiiSubjectKms(flaky);
    await createRow(anonPlainEntity, { note: "one", label: "a" });
    await createRow(anonPlainEntity, { note: "two", label: "b" });
    flaky.failNextErase = true;

    const first = await runCleanup();
    expect(first.anonymized).toBe(1);

    const retry = await runCleanup();
    expect(retry.anonymized).toBe(1);
    const labels = await asRawClient(stack.db).unsafe(`SELECT label FROM read_c9_anon_plain`, []);
    expect(labels.map((row) => propertyOf(row, "label"))).toEqual(["[ANONYMIZED]", "[ANONYMIZED]"]);
    expect((await runCleanup()).anonymized).toBe(0);
  });

  test("rows that keep failing are reported as anonymize_failed, once per entity", async () => {
    configurePiiSubjectKms(new UnreachableKms());
    await createRow(anonPlainEntity, { note: "one", label: "a" });
    await createRow(anonPlainEntity, { note: "two", label: "b" });

    const result = await runCleanup();

    expect(result.anonymized).toBe(0);
    expect(
      result.skipped.filter(
        (skip) => skip.entityName === anonPlainEntity.name && skip.reason === "anonymize_failed",
      ),
    ).toHaveLength(1);
  });

  test("the snapshots of the anonymized row are deleted", async () => {
    const rowId = await createRow(anonPiiEntity, { note: "secret" });
    await stack.http.writeOk(
      "c9-retention-kms-fixtures:write:take-snapshot",
      { id: rowId, note: "secret" },
      createTestUser({ tenantId, roles: ["TenantAdmin"] }),
    );
    const snapshots = () => selectMany(stack.db, snapshotsTable, { aggregateId: rowId });
    expect(await snapshots()).toHaveLength(1);

    await runCleanup();

    expect(await snapshots()).toHaveLength(0);
  });

  test("the key of the owning user in the same row stays", async () => {
    const ownerUserId = crypto.randomUUID();
    const rowId = await createRow(anonWithOwnerEntity, {
      ownerUserId,
      note: "secret",
      ownerNote: "owner secret",
    });
    await expect(kms.getKey({ kind: "user", userId: ownerUserId })).resolves.toBeInstanceOf(Buffer);

    expect((await runCleanup()).anonymized).toBe(1);

    await expect(
      kms.getKey({ kind: "record", entity: anonWithOwnerEntity.name, id: rowId }),
    ).rejects.toThrow(KeyErasedError);
    await expect(kms.getKey({ kind: "user", userId: ownerUserId })).resolves.toBeInstanceOf(Buffer);
  });
});

describe("runRetentionCleanup :: hardDelete crypto-shredding", () => {
  test("erases a recordOwned row's own key, leaves a userOwned row's owner key untouched", async () => {
    const tenantId = testTenantId(9);
    const ownerUserId = crypto.randomUUID();
    const recordRowId = await seedRecordOwned(tenantId, pastIso);
    const userRowId = await seedUserOwned(tenantId, ownerUserId, pastIso);

    // Sanity: both keys exist and are readable before cleanup runs.
    await expect(
      kms.getKey({ kind: "record", entity: "c9-record-owned", id: recordRowId }),
    ).resolves.toBeInstanceOf(Buffer);
    await expect(kms.getKey({ kind: "user", userId: ownerUserId })).resolves.toBeInstanceOf(Buffer);

    const result = await runRetentionCleanup({
      db: stack.db,
      registry: stack.registry,
      tenantId,
      preloadedTenantPreset: null,
      now,
    });

    expect(result.hardDeleted).toBe(2);

    const recordRows = await asRawClient(stack.db).unsafe(
      `SELECT id FROM read_c9_record_owned WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(recordRows).toHaveLength(0);
    await expect(
      kms.getKey({ kind: "record", entity: "c9-record-owned", id: recordRowId }),
    ).rejects.toThrow(KeyErasedError);

    const userRows = await asRawClient(stack.db).unsafe(
      `SELECT id FROM read_c9_user_owned WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(userRows).toHaveLength(0);
    expect(userRowId).toBeTruthy();
    // The owner's key must survive — it is not this row's own subject.
    await expect(kms.getKey({ kind: "user", userId: ownerUserId })).resolves.toBeInstanceOf(Buffer);
  });

  test("deletes the snapshots of the purged row and leaves the snapshots of a neighbour row", async () => {
    const tenantId = testTenantId(9);
    const purgedId = await seedRecordOwned(tenantId, pastIso);
    const neighbourId = await seedRecordOwned(tenantId, now.toString());
    for (const id of [purgedId, neighbourId]) {
      await stack.http.writeOk(
        "c9-retention-kms-fixtures:write:take-record-owned-snapshot",
        { id },
        createTestUser({ tenantId, roles: ["TenantAdmin"] }),
      );
    }
    const snapshots = (aggregateId: string) =>
      selectMany(stack.db, snapshotsTable, { aggregateId });
    expect(await snapshots(purgedId)).toHaveLength(1);

    const result = await runRetentionCleanup({
      db: stack.db,
      registry: stack.registry,
      tenantId,
      preloadedTenantPreset: null,
      now,
    });

    expect(result.hardDeleted).toBe(1);
    expect(await snapshots(purgedId)).toHaveLength(0);
    expect(await snapshots(neighbourId)).toHaveLength(1);
  });

  test("whenAbsent self: erases the record key of an ownerless row, leaves the owner key of an owned row", async () => {
    const tenantId = testTenantId(9);
    const ownerUserId = crypto.randomUUID();
    const insert = (owner: string | null): Promise<string> =>
      seedExpiredRow(selfFallbackEntity, { tenantId, ownerUserId: owner, note: "pii" }, pastIso);
    const ownerlessId = await insert(null);
    await insert(ownerUserId);

    const result = await runRetentionCleanup({
      db: stack.db,
      registry: stack.registry,
      tenantId,
      preloadedTenantPreset: null,
      now,
    });

    expect(result.hardDeleted).toBe(2);
    await expect(
      kms.getKey({ kind: "record", entity: "c9-self-fallback", id: ownerlessId }),
    ).rejects.toThrow(KeyErasedError);
    await expect(kms.getKey({ kind: "user", userId: ownerUserId })).resolves.toBeInstanceOf(Buffer);
  });
});
