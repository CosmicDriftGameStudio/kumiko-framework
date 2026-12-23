// What a developer does to an entity, applied to a real database: new tables, added fields, and
// the rows from before the change. CI also runs this folder under several process time zones.

import { describe, expect, test } from "bun:test";
import { seedRow } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createBooleanField,
  createDateField,
  createEntity,
  createNumberField,
  createTextField,
  createTimestampField,
  defineFeature,
} from "../../engine/index.ts";
import { extractPgError } from "../pg-error.ts";
import { asRawClient, selectMany } from "../query.ts";
import { buildEntityTable } from "../table-builder.ts";
import {
  unsafeCreateEntityTable,
  unsafeEnsureEntityTable,
  unsafePushTables,
} from "../table-push.ts";
import { dbStage, plainText, requiredText } from "./db-stage.ts";

const stage = dbStage();
const run = (sql: string) => asRawClient(stage.unscopedDb).unsafe<Record<string, unknown>>(sql);

/** Column name to type, with NOT NULL where it holds. */
async function columnsOf(tableName: string): Promise<Record<string, string>> {
  const columns = await run(
    `SELECT column_name AS name,
            data_type || CASE is_nullable WHEN 'NO' THEN ' NOT NULL' ELSE '' END AS type
       FROM information_schema.columns WHERE table_name = '${tableName}'`,
  );
  return Object.fromEntries(columns.map(({ name, type }) => [String(name), String(type)]));
}

const seedFixture = (table: Parameters<typeof seedRow>[1], values: Record<string, unknown>) =>
  seedRow(
    stage.db,
    table,
    { tenantId: "00000000-0000-4000-8000-000000000001", ...values },
    { projectionOnly: "fixture plants a projection row without its event" },
  );

test("an entity gets a table with base columns, its fields and a tenant index", async () => {
  const post = createEntity({
    name: "post",
    table: "new_posts",
    fields: {
      title: requiredText,
      body: plainText,
      viewCount: createNumberField(),
      publishedAt: createDateField(),
      isDraft: createBooleanField({ default: true }),
    },
  });
  const product = createEntity({
    name: "product",
    table: "new_products",
    fields: { name: plainText },
    softDelete: true,
  });
  const features = [
    defineFeature("blog", (r) => {
      r.entity(post);
    }),
    defineFeature("shop", (r) => {
      r.entity(product);
    }),
  ];
  const entities = features.flatMap((feature) => Object.entries(feature.entities ?? {}));
  const tables = entities.map(([name, entity]) => [name, buildEntityTable({ ...entity, name })]);
  await unsafePushTables(stage.unscopedDb, Object.fromEntries(tables));

  const baseColumns = {
    id: "uuid NOT NULL",
    tenant_id: "uuid NOT NULL",
    version: "integer NOT NULL",
    inserted_at: "timestamp with time zone NOT NULL",
    modified_at: "timestamp with time zone",
    inserted_by_id: "text",
    modified_by_id: "text",
  };
  expect(await columnsOf("new_posts")).toEqual({
    ...baseColumns,
    title: "text NOT NULL",
    body: "text",
    view_count: "double precision",
    published_at: "date",
    is_draft: "boolean NOT NULL",
  });
  expect(await columnsOf("new_products")).toEqual({
    ...baseColumns,
    name: "text",
    is_deleted: "boolean NOT NULL",
    deleted_at: "timestamp with time zone",
    deleted_by_id: "text",
  });

  const indexes = await run(
    `SELECT tablename, indexdef FROM pg_indexes
      WHERE indexname IN ('new_posts_tenant_id_idx', 'new_products_tenant_id_idx')
      ORDER BY tablename`,
  );
  expect(indexes.map(({ tablename }) => tablename)).toEqual(["new_posts", "new_products"]);
  for (const { indexdef } of indexes) expect(indexdef).toContain("tenant_id");
});

const requiredWithDefault = { required: true, default: "[]" } as const;
test.each([
  ["optional", plainText, "text", null],
  ["boolean", createBooleanField({ default: false }), "boolean NOT NULL", false],
  [
    "required",
    createTextField({ ...requiredWithDefault, personal: false, reason: "test_fixture" }),
    "text NOT NULL",
    "[]",
  ],
])(
  "a row from before an added %s field stays and gets its default",
  async (kind, added, type, value) => {
    const definition = { name: "account", table: `added_${kind}` };
    const before = buildEntityTable(
      createEntity({ ...definition, fields: { email: requiredText } }),
    );
    await unsafePushTables(stage.unscopedDb, { account: before });
    await seedFixture(before, { email: "x@y.z" });

    const fields = { email: requiredText, added };
    const after = buildEntityTable(createEntity({ ...definition, fields }));
    await unsafePushTables(stage.unscopedDb, { account: after }, { account: before });

    expect(await columnsOf(definition.table)).toMatchObject({
      email: "text NOT NULL",
      added: type,
    });
    expect(await selectMany(stage.db, after)).toMatchObject([{ email: "x@y.z", added: value }]);
  },
);

// A timestamptz column would shift the day with the time zone of the session or the process.
test.each([
  ["a string", (day: string) => day, "2026-03-15"],
  ["a PlainDate", (day: string) => Temporal.PlainDate.from(day), "2026-12-31"],
])("a day written as %s is stored as that date and read as PlainDate", async (_, write, day) => {
  const invoice = createEntity({
    name: "invoice",
    table: "dated_invoices",
    fields: { periodFrom: createDateField({ required: true }) },
  });
  const table = buildEntityTable(invoice);
  await run(`DROP TABLE IF EXISTS dated_invoices`);
  await unsafePushTables(stage.unscopedDb, { invoice: table });
  expect(await columnsOf("dated_invoices")).toMatchObject({ period_from: "date NOT NULL" });
  await seedFixture(table, { periodFrom: write(day) });

  const rows = await selectMany(stage.db, table);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.["periodFrom"]).toBeInstanceOf(Temporal.PlainDate);
  expect(String(rows[0]?.["periodFrom"])).toBe(day);
});

// A field called `source` once replaced the marker of the same name on the table object, and
// writing any instant then failed.
test("an entity with a field called source stores its instants", async () => {
  const entity = createEntity({
    name: "sourced",
    table: "sourced_rows",
    fields: { source: requiredText, seenAt: createTimestampField({}) },
  });
  const table = buildEntityTable(entity);
  await unsafeCreateEntityTable(stage.unscopedDb, entity, "sourced");
  const insertedAt = Temporal.Instant.from("2026-01-15T12:00:00Z");
  await seedFixture(table, { source: "import", insertedAt });

  const rows = await selectMany(stage.db, table);
  expect(rows).toMatchObject([{ source: "import" }]);
  expect(rows[0]?.["insertedAt"]).toBeInstanceOf(Temporal.Instant);
  expect(String(rows[0]?.["insertedAt"])).toBe("2026-01-15T12:00:00Z");
});

// The dev server starts on the database of its last run.
test("ensuring a table creates it once, creating it again does not throw", async () => {
  const entity = createEntity({ name: "probe", table: "ensured", fields: { title: requiredText } });
  const ensure = () => unsafeEnsureEntityTable(stage.unscopedDb, entity, "probe");

  expect(await columnsOf("ensured")).toEqual({});
  expect(await ensure()).toBe(true);
  expect(await columnsOf("ensured")).toMatchObject({ title: "text NOT NULL" });
  expect(await ensure()).toBe(false);
  expect(await unsafeCreateEntityTable(stage.unscopedDb, entity, "probe")).toBeUndefined();
});

// A field that becomes required adds SET NOT NULL to the migration of an existing app. Before
// deploying it, count the NULLs in the column.
describe("making a column required", () => {
  const NOT_NULL_VIOLATION = "23502";
  const outcome = (sql: string) =>
    run(sql).then(
      () => "done",
      (error: unknown) => extractPgError(error)?.code,
    );

  test.each([
    ["refused while a row has no value", "holey", ["foo", null], NOT_NULL_VIOLATION, "text"],
    ["done when every row has one", "filled", ["foo", "bar"], "done", "text NOT NULL"],
    ["done on an empty table", "empty", [], "done", "text NOT NULL"],
  ])("is %s", async (_, name, values, expected, column) => {
    const table = `required_${name}`;
    await run(`CREATE TABLE ${table} (id serial PRIMARY KEY, key text)`);
    for (const value of values) {
      await asRawClient(stage.unscopedDb).unsafe(`INSERT INTO ${table} (key) VALUES ($1)`, [value]);
    }

    expect(await outcome(`ALTER TABLE ${table} ALTER COLUMN key SET NOT NULL`)).toBe(expected);

    expect(await columnsOf(table)).toMatchObject({ key: column });
    expect(await run(`SELECT key FROM ${table} ORDER BY id`)).toEqual(
      values.map((key) => ({ key })),
    );
    const insertNull = await outcome(`INSERT INTO ${table} (key) VALUES (NULL)`);
    expect(insertNull).toBe(expected === "done" ? NOT_NULL_VIOLATION : "done");
  });
});
