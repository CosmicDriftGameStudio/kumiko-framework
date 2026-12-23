import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { seedRow } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { asRawClient, selectMany } from "../../db/query.ts";
import {
  createBooleanField,
  createDateField,
  createEntity,
  createNumberField,
  createTextField,
  defineFeature,
} from "../../engine/index.ts";
import type { FeatureDefinition } from "../../engine/types/index.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { buildEntityTable } from "../table-builder.ts";
import { type BunTestDb, createTestDb } from "./query/bun-test-db.ts";

/**
 * Integration tests for the schema migration workflow.
 * Tests real developer scenarios: new feature, add field, change field, etc.
 *
 * Each test simulates:
 *   1. Developer defines/changes entities
 *   2. buildEntityTable creates Drizzle table objects
 *   3. Schema is applied to a real database via unsafePushTables (drizzle-kit push)
 *   4. We verify the DB state matches expectations
 */

let testDb: BunTestDb;

beforeAll(async () => {
  await ensureTemporalPolyfill();
  testDb = await createTestDb();
});

afterAll(async () => {
  await testDb?.cleanup();
});

// Helper: apply schema by building Drizzle tables and pushing via drizzle-kit
async function applySchema(features: readonly FeatureDefinition[]): Promise<void> {
  const tables: Record<string, unknown> = {};
  for (const feature of features) {
    for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
      tables[entityName] = buildEntityTable({ ...entity, name: entityName });
    }
  }
  await unsafePushTables(testDb.db, tables);
}

// Helper: read column info from information_schema
async function getTableColumns(
  tableName: string,
): Promise<Map<string, { dataType: string; isNullable: boolean }>> {
  const rows = await asRawClient(testDb.db).unsafe<{
    column_name: string;
    data_type: string;
    is_nullable: string;
  }>(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position`,
    [tableName],
  );

  const result = new Map<string, { dataType: string; isNullable: boolean }>();
  for (const row of rows) {
    result.set(row.column_name, {
      dataType: row.data_type,
      isNullable: row.is_nullable === "YES",
    });
  }
  return result;
}

const text = () => createTextField({ personal: false, reason: "test_fixture" });
const requiredText = () =>
  createTextField({ required: true, personal: false, reason: "test_fixture" });

function entityFeature(
  featureName: string,
  definition: Parameters<typeof createEntity>[0],
): FeatureDefinition {
  return defineFeature(featureName, (r) => {
    r.entity(createEntity(definition));
  });
}

async function seedFixtureRow(
  table: ReturnType<typeof buildEntityTable>,
  values: Record<string, unknown>,
): Promise<void> {
  await seedRow(
    testDb.db,
    table,
    { tenantId: "00000000-0000-4000-8000-000000000001", ...values },
    { projectionOnly: "fixture plants a projection row without its event" },
  );
}

describe("schema migration workflows", () => {
  test("workflow 1: new feature creates table with all base + field columns", async () => {
    const fields = {
      title: requiredText(),
      body: text(),
      viewCount: createNumberField(),
      publishedAt: createDateField(),
      isDraft: createBooleanField({ default: true }),
    };

    await applySchema([entityFeature("blog", { name: "post", table: "wf1_posts", fields })]);

    const columns = await getTableColumns("wf1_posts");
    expect([...columns.keys()]).toEqual(
      expect.arrayContaining([
        "id",
        "tenant_id",
        "version",
        "inserted_at",
        "modified_at",
        "inserted_by_id",
        "modified_by_id",
      ]),
    );
    expect(columns.get("title")?.dataType).toBe("text");
    expect(columns.get("body")?.dataType).toBe("text");
    expect(columns.get("view_count")?.dataType).toBe("double precision");
    expect(columns.get("published_at")?.dataType).toBe("date");
    expect(columns.get("is_draft")?.dataType).toBe("boolean");
    expect(columns.get("is_draft")?.isNullable).toBe(false); // has default → NOT NULL
    expect(columns.has("is_deleted")).toBe(false);
  });

  test("workflow 1b: tenant_id index is created on every table", async () => {
    const definition = { name: "article", table: "wf1b_articles", fields: { title: text() } };
    await applySchema([entityFeature("indexed-blog", definition)]);

    const indexRows = await asRawClient(testDb.db).unsafe<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'wf1b_articles' AND indexname = 'wf1b_articles_tenant_id_idx'`,
    );
    expect(indexRows.length).toBe(1);
    expect(indexRows[0]?.indexdef).toContain("tenant_id");
  });

  test("workflow 2: add field to existing entity → ADD COLUMN", async () => {
    const definition = { name: "user", table: "wf2_users" };
    const initial = buildEntityTable(createEntity({ ...definition, fields: { email: text() } }));
    await unsafePushTables(testDb.db, { user: initial });

    const fields = { email: text(), displayName: text() };
    const updated = buildEntityTable(createEntity({ ...definition, fields }));
    await unsafePushTables(testDb.db, { user: updated }, { user: initial });

    const columns = await getTableColumns("wf2_users");
    expect(columns.has("display_name")).toBe(true);
    expect(columns.has("email")).toBe(true);
    expect(columns.get("display_name")?.dataType).toBe("text");
  });

  test("workflow 3: add required boolean field with default → safe ADD COLUMN", async () => {
    const definition = { name: "project", table: "wf3_projects" };
    const initial = buildEntityTable(createEntity({ ...definition, fields: { name: text() } }));
    await unsafePushTables(testDb.db, { project: initial });
    // A row from before the change proves ADD COLUMN with default keeps existing rows working.
    await seedFixtureRow(initial, { name: "Test Project" });

    const fields = { name: text(), isArchived: createBooleanField({ default: false }) };
    const updated = buildEntityTable(createEntity({ ...definition, fields }));
    await unsafePushTables(testDb.db, { project: updated }, { project: initial });

    const rows = await selectMany(testDb.db, updated);
    expect(rows[0]).toMatchObject({ name: "Test Project", isArchived: false });
  });

  test("workflow 3b: text field with default → DEFAULT-clause backfills existing rows", async () => {
    // Without the DEFAULT clause, ALTER TABLE ADD COLUMN of a NOT NULL text column fails on
    // existing data; the text branch in table-builder once ignored `field.default`.
    const definition = { name: "user", table: "wf3b_users" };
    const initial = buildEntityTable(
      createEntity({ ...definition, fields: { email: requiredText() } }),
    );
    await unsafePushTables(testDb.db, { user: initial });
    await seedFixtureRow(initial, { email: "x@y.z" });

    const roles = createTextField({
      required: true,
      default: "[]",
      personal: false,
      reason: "test_fixture",
    });
    const fields = { email: requiredText(), roles };
    const updated = buildEntityTable(createEntity({ ...definition, fields }));
    await unsafePushTables(testDb.db, { user: updated }, { user: initial });

    const rows = await selectMany(testDb.db, updated);
    expect(rows[0]).toMatchObject({ email: "x@y.z", roles: "[]" });
  });

  test("workflow 4: activate soft delete → adds 3 columns", async () => {
    const definition = { name: "task", table: "wf4_tasks", fields: { title: text() } };

    await applySchema([entityFeature("tasks", { ...definition, softDelete: true })]);

    const columns = await getTableColumns("wf4_tasks");
    expect(columns.has("is_deleted")).toBe(true);
    expect(columns.get("is_deleted")?.isNullable).toBe(false);
    expect(columns.has("deleted_at")).toBe(true);
    expect(columns.get("deleted_at")?.isNullable).toBe(true);
    expect(columns.has("deleted_by_id")).toBe(true);
  });

  test("workflow 5: multiple features each create their own tables", async () => {
    const article = { name: "article", table: "wf5_articles", fields: { title: text() } };
    const product = {
      name: "product",
      table: "wf5_products",
      fields: { name: text(), price: createNumberField() },
    };

    await applySchema([entityFeature("blog", article), entityFeature("shop", product)]);

    const articleColumns = await getTableColumns("wf5_articles");
    const productColumns = await getTableColumns("wf5_products");
    expect(articleColumns.has("title")).toBe(true);
    expect(productColumns.has("name")).toBe(true);
    expect(productColumns.has("price")).toBe(true);
  });
});

async function pushInvoiceTable(tableName: string) {
  const entity = createEntity({
    name: "invoice",
    table: tableName,
    fields: { periodFrom: createDateField({ required: true }) },
  });
  const table = buildEntityTable(entity);
  await unsafePushTables(testDb.db, { invoice: table });
  return table;
}

// `type:"date"` used to be a TIMESTAMPTZ alias — read
// gave back an ISO Instant, write took a bare "yyyy-mm-dd" that bound
// straight to a timestamptz column via the session TZ. Both sides are now a
// real PG `date` column round-tripping Temporal.PlainDate. This test proves
// the full path (write → column DDL → read) and — since it lives under
// `packages/framework/src/db/__tests__/`, the same glob the CI `tz-matrix`
// job (.github/workflows/ci.yml) runs under America/Los_Angeles, Europe/
// Berlin, Asia/Tokyo and Pacific/Apia — proves it independent of process TZ.
describe("date field — real DATE column, no TZ dependence", () => {
  test("column is a genuine `date`, not timestamptz", async () => {
    await pushInvoiceTable("df1_invoices");
    const columns = await getTableColumns("df1_invoices");
    expect(columns.get("period_from")?.dataType).toBe("date");
  });

  test.each<[string, string, () => unknown, string]>([
    ["a written calendar day", "df2_invoices", () => "2026-03-15", "2026-03-15"],
    [
      "a Temporal.PlainDate value on write",
      "df3_invoices",
      () => Temporal.PlainDate.from("2026-12-31"),
      "2026-12-31",
    ],
  ])("%s round-trips exactly, as Temporal.PlainDate", async (_, tableName, written, day) => {
    const table = await pushInvoiceTable(tableName);
    await seedFixtureRow(table, { periodFrom: written() });

    const rows = await selectMany(testDb.db, table);
    expect(rows).toHaveLength(1);
    const periodFrom = (rows[0] as { periodFrom: unknown }).periodFrom;
    expect(periodFrom).toBeInstanceOf(Temporal.PlainDate);
    expect((periodFrom as Temporal.PlainDate).toString()).toBe(day);
  });
});
