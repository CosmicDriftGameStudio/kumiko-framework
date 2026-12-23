// reindexEntity — Integration Test
// Proves: rows written before a search consumer ever indexed them (the
// searchable:true added retroactively) become findable
// after a backfill run, soft-deleted rows stay excluded, and dryRun writes
// nothing.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  asRawClient,
  buildEntityTable,
  createEventStoreExecutor,
} from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { reindexEntity, type SearchAdapter } from "@cosmicdrift/kumiko-framework/search";
import { expectSuccess, resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { TestUsers } from "../../seeding/seed-users.ts";

const widgetEntity = createEntity({
  name: "widget",
  table: "read_reindex_widgets",
  softDelete: true,
  fields: {
    name: createTextField({
      personal: false,
      reason: "test_fixture",
      required: true,
      searchable: true,
    }),
  },
});

const widgetTable = buildEntityTable(widgetEntity);

// Own table for the drop-column test: Bun.SQL caches prepared statements per
// pooled connection, and a connection that already ran reindexEntity's
// `SELECT *` on a table fails with "cached plan must not change result type"
// after that table loses a column. A table no earlier test has scanned keeps
// the outcome independent of which pooled connection the scan lands on.
const gadgetEntity = createEntity({
  name: "gadget",
  table: "read_reindex_gadgets",
  fields: {
    name: createTextField({
      personal: false,
      reason: "test_fixture",
      required: true,
      searchable: true,
    }),
  },
});

const gadgetTable = buildEntityTable(gadgetEntity);

const widgetFeature = defineFeature("reindex-test", (r) => {
  r.entity(widgetEntity);
  r.entity(gadgetEntity);
});

// pii + searchable — the read-table column holds ciphertext, a
// naive backfill would index blobs (or resurrect a crypto-shredded row).
const contactEntity = createEntity({
  name: "contact",
  table: "read_reindex_contacts",
  fields: {
    label: createTextField({ required: true, maxLength: 100, personal: "self", find: "fuzzy" }),
  },
});
const contactTable = buildEntityTable(contactEntity);
const contactFeature = defineFeature("reindex-pii-test", (r) => {
  r.entity(contactEntity);
});

let stack: TestStack;
let kms: InMemoryKmsAdapter;
const admin = TestUsers.admin;

beforeAll(async () => {
  stack = await setupTestStack({ features: [widgetFeature, contactFeature] });
  // Shared across both pii tests below (not per-test) — reindexEntity scans
  // the whole tenant table regardless of which test created which row, so a
  // fresh KMS instance per test would make earlier rows' subject keys
  // unresolvable (KeyNotFoundError) instead of exercising the erased path.
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
});

afterAll(async () => {
  resetPiiSubjectKmsForTests();
  await stack.cleanup();
});

function seedExecutor() {
  return createEventStoreExecutor(widgetTable, widgetEntity, { entityName: "widget" });
}

const contactExecutor = () =>
  createEventStoreExecutor(contactTable, contactEntity, { entityName: "contact" });

function tenantDb(db: TestStack["db"] = stack.db) {
  return createTenantDb({
    db,
    tenantId: admin.tenantId,
    mode: "system",
    reason: "test reindex reads entity rows across tenants",
  });
}

async function seed(
  executor: ReturnType<typeof seedExecutor> | ReturnType<typeof contactExecutor>,
  payload: Record<string, unknown>,
  db = tenantDb(),
) {
  const created = await executor.create(payload, admin, db);
  expectSuccess(created);
  return created.data.id;
}

async function deleteWidget(id: string | number): Promise<void> {
  expectSuccess(await seedExecutor().delete({ id }, admin, tenantDb()));
}

type ReindexOptions = Parameters<typeof reindexEntity>[5];
const reindex = (entity: string, options?: ReindexOptions, adapter = stack.search) =>
  reindexEntity(stack.db, stack.registry, adapter, entity, admin.tenantId, options);

const search = (term: string, filterType: string) =>
  stack.search.search(admin.tenantId, term, { filterType });
const widgetHits = async (term: string) => (await search(term, "widget")).map((h) => h.entityId);
const contactHits = async (term: string) =>
  (await search(term, "contact")).map((h) => String(h.entityId));

describe("reindexEntity", () => {
  test("indexes rows that were never drained through the search consumer", async () => {
    const id = await seed(seedExecutor(), { name: "Backfillable Widget" });

    // No stack.eventDispatcher.runOnce() call — simulates rows that existed
    // before search indexing ever ran for this entity.
    expect(await search("backfillable", "widget")).toHaveLength(0);

    const result = await reindex("widget");
    expect(result.indexedRows).toBe(1);
    expect(result.failures).toHaveLength(0);

    expect(await widgetHits("backfillable")).toContain(id);
  });

  test("skips soft-deleted rows", async () => {
    const id = await seed(seedExecutor(), { name: "Erased Widget" });
    await deleteWidget(id);

    await reindex("widget");

    expect(await widgetHits("erased")).not.toContain(id);
  });

  test("rows deleted while the scan runs do not make it skip later rows", async () => {
    for (let n = 1; n <= 5; n++) await seed(seedExecutor(), { name: `Keyset Widget ${n}` });
    const client = asRawClient(stack.db);
    const [{ count } = { count: "0" }] = await client.unsafe<{ count: string }>(
      `SELECT count(*)::text AS count FROM "read_reindex_widgets" WHERE "tenant_id" = $1 AND "is_deleted" IS NOT TRUE`,
      [admin.tenantId],
    );
    const rowsBeforeScan = Number(count);
    expect(rowsBeforeScan).toBeGreaterThanOrEqual(5);

    // Removing each batch's rows right after it was read shifts an OFFSET window past the next rows.
    const deletingAdapter = Object.assign(Object.create(stack.search), {
      indexBatch: async (_tenantId: string, docs: readonly { entityId: string }[]) => {
        for (const doc of docs) {
          await client.unsafe(`DELETE FROM "read_reindex_widgets" WHERE "id" = $1`, [doc.entityId]);
        }
      },
    });

    const result = await reindex("widget", { batchSize: 2 }, deletingAdapter);

    expect(result.scannedRows).toBe(rowsBeforeScan);
    expect(result.failures).toHaveLength(0);
  });

  test("a row soft-deleted between the batch read and the write leaves nothing in the index", async () => {
    const id = await seed(seedExecutor(), { name: "Racedelete Widget" });

    const result = await reindex("widget", { afterBatchRead: () => deleteWidget(id) });

    expect(result.failures).toHaveLength(0);
    expect(await widgetHits("racedelete")).not.toContain(id);
  });

  test("a row edited between the batch read and the write is rewritten with the new text", async () => {
    const id = await seed(seedExecutor(), { name: "Raceedit Before" });

    await reindex("widget", {
      afterBatchRead: async () => {
        const updated = await seedExecutor().update(
          { id, changes: { name: "Raceedit After" } },
          admin,
          tenantDb(),
          { skipOptimisticLock: true },
        );
        if (!updated.isSuccess) throw new Error("update failed");
      },
    });

    expect(await widgetHits("before")).not.toContain(id);
    expect(await widgetHits("after")).toContain(id);
  });

  test("dryRun scans without writing to the index", async () => {
    await seed(seedExecutor(), { name: "DryRun Widget" });

    const result = await reindex("widget", { dryRun: true });
    expect(result.indexedRows).toBe(0);
    expect(result.wouldIndexRows).toBeGreaterThan(0);

    expect(await search("dryrun", "widget")).toHaveLength(0);
  });

  // a searchable field with no matching read-table
  // column (dropped/never-migrated) used to push one identical failures[]
  // entry per scanned row instead of failing fast — fails loud on the first
  // row's column set instead, which is invariant across the whole scan.
  test("throws immediately when a searchable field has no matching column, without scanning every row", async () => {
    const executor = createEventStoreExecutor(gadgetTable, gadgetEntity, { entityName: "gadget" });
    await executor.create({ name: "Row A" }, admin, tenantDb());
    await executor.create({ name: "Row B" }, admin, tenantDb());

    await asRawClient(stack.db).unsafe(`ALTER TABLE "read_reindex_gadgets" DROP COLUMN "name"`);
    await expect(reindex("gadget")).rejects.toThrow(/searchable field "name" is not mappable/);
  });

  // reindexEntity read the read-table row (ciphertext for pii+
  // searchable fields) straight into the search document, skipping the
  // decrypt step createSearchEventConsumer applies on the live path.
  test("decrypts pii+searchable fields before indexing — backfill is findable by plaintext, not ciphertext", async () => {
    const plain = "UniqueReindexPiiLabel1611";
    const id = await seed(contactExecutor(), { label: plain });

    // No dispatcher run — row exists only on the read-table, ciphertext.
    const row = (
      await asRawClient(stack.db).unsafe(
        `SELECT label FROM "read_reindex_contacts" WHERE id = $1`,
        [id],
      )
    )[0] as { label: string };
    expect(isPiiCiphertext(row.label)).toBe(true);

    const result = await reindex("contact");
    expect(result.indexedRows).toBe(1);
    expect(result.failures).toHaveLength(0);

    expect(await contactHits(plain)).toContain(String(id));
  });

  test("skips a row whose subject key was already erased — reindex must not resurrect a crypto-shredded row", async () => {
    const plain = "ErasedReindexPiiLabel1611";
    const id = await seed(contactExecutor(), { label: plain });

    // pii: true → subject key is the entity id itself.
    await kms.eraseKey({ kind: "user", userId: String(id) });

    const result = await reindex("contact");
    // Shares the tenant/table with the preceding test, so other rows may
    // also index here — what matters is that THIS erased row didn't.
    expect(result.failures).toHaveLength(0);

    expect(await contactHits(plain)).not.toContain(String(id));
  });

  test("a subject erased between the batch read and the write leaves nothing in the index", async () => {
    const plain = "RaceErasedPiiLabel1611";
    const id = await seed(contactExecutor(), { label: plain });

    const result = await reindex("contact", {
      afterBatchRead: async () => {
        await kms.eraseKey({ kind: "user", userId: String(id) });
      },
    });
    expect(result.failures).toHaveLength(0);

    expect(await contactHits(plain)).not.toContain(String(id));
  });
});

describe("reindexEntity connection lifecycle", () => {
  test("a reindex abandoned while its adapter stalls does not keep the database open after cleanup", async () => {
    const ownStack = await setupTestStack({ features: [widgetFeature] });
    try {
      await seed(seedExecutor(), { name: "Stalled Widget" }, tenantDb(ownStack.db));

      const indexBatchReached = Promise.withResolvers<void>();
      const stallingAdapter: SearchAdapter = {
        ...ownStack.search,
        indexBatch: () => {
          indexBatchReached.resolve();
          return new Promise<void>(() => {});
        },
      };
      // Callers like a boot rebuild race this against their own timeout and move on.
      const run = reindexEntity(
        ownStack.db,
        ownStack.registry,
        stallingAdapter,
        "widget",
        admin.tenantId,
      );
      await Promise.race([
        indexBatchReached.promise,
        run.then(() => {
          throw new Error("reindex settled before indexBatch");
        }),
      ]);
    } catch (e) {
      await ownStack.cleanup();
      throw e;
    }

    await expect(ownStack.cleanup()).resolves.toBeUndefined();
  });
});
