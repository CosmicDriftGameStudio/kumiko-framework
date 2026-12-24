import { describe, expect, test } from "bun:test";
import { createEntity, createReferenceField } from "../../engine/factories.ts";
import { sql } from "../dialect.ts";
import type { EntityTableMeta } from "../entity-table-meta.ts";
import { deriveEntityTableMeta } from "../entity-table-meta.ts";
import { buildEntityTable } from "../table-builder.ts";
import { requireEntityTableMeta } from "../table-introspection.ts";
import { plainText } from "./unit-stage.ts";

// buildEntityTable serves the runtime, deriveEntityTableMeta the migration. Any difference
// between the two lets the migrated table drift from the one the code expects.

const withDefaults = createEntity({
  name: "lockstepProbe",
  table: "read_lockstep_probe",
  fields: {
    title: { type: "text", required: true, default: "untitled" },
    active: { type: "boolean", default: true },
    status: { type: "select", options: ["open", "done"], required: true, default: "open" },
    tags: { type: "multiSelect", options: ["a", "b"] },
    attempt: { type: "number", required: true, default: 1 },
    bytes: { type: "bigInt", default: 0 },
    rate: { type: "decimal", precision: 6, scale: 4, required: true, default: 1.5 },
    price: { type: "money" },
    meta: { type: "embedded", fields: {} },
    postings: {
      type: "embedded",
      multiple: true,
      schema: { accountId: { type: "text", required: true } },
    },
    startedAt: { type: "timestamp", required: true },
    settings: { type: "jsonb" },
    lines: { type: "jsonb", emptyValue: "array" },
  },
  indexes: [{ columns: ["tenantId", "insertedAt"] }],
});

const withSoftDelete = createEntity({
  name: "lockstepProbeSd",
  table: "read_lockstep_probe_sd",
  fields: {
    title: { type: "text", required: true },
    ownerId: { type: "text", required: true },
    status: { type: "select", options: ["open", "done"], required: true, default: "open" },
  },
  softDelete: true,
  indexes: [
    { columns: ["ownerId"] },
    { columns: ["ownerId", "status"], unique: true },
    { columns: ["title"], unique: true, where: sql`status = 'open'`, name: "open_title_unique" },
  ],
});

const lookupable = {
  fields: {
    email: { type: "text", required: true, pii: true, lookupable: true },
    tenantSlug: { type: "text", required: true },
  },
  indexes: [{ columns: ["tenantSlug", "email"], unique: true }],
} as const;
const withLookup = createEntity({
  name: "lockstepProbeBidx",
  table: "read_lockstep_probe_bidx",
  ...lookupable,
});
const withLookupAndSoftDelete = createEntity({
  name: "lockstepProbeBidxSd",
  table: "read_lockstep_probe_bidx_sd",
  softDelete: true,
  ...lookupable,
});

const withReferences = createEntity({
  name: "lockstepRefs",
  table: "read_lockstep_refs",
  fields: {
    propertyId: createReferenceField({ entity: "property" }),
    tagIds: createReferenceField({ entity: "tag", multiple: true }),
    ownerId: createReferenceField({ entity: "owner" }),
    title: plainText,
  },
  indexes: [{ columns: ["ownerId", "title"] }],
});

function byName<T extends { name: string }>(items: readonly T[]): readonly T[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name));
}

const columnOf = (meta: EntityTableMeta, name: string) =>
  meta.columns.find((column) => column.name === name);
const indexEndingWith = (meta: EntityTableMeta, suffix: string) =>
  meta.indexes.find((index) => index.name.endsWith(suffix));

describe("the runtime table and the migration agree on columns and indexes", () => {
  test.each([
    ["every field type and its default", withDefaults],
    ["soft delete with unique, partial and multi-column indexes", withSoftDelete],
    ["a lookupable field", withLookup],
    ["a lookupable field with soft delete", withLookupAndSoftDelete],
    ["reference fields", withReferences],
  ])("%s", (_name, entity) => {
    const runtime = requireEntityTableMeta(buildEntityTable(entity), "test");
    const migration = deriveEntityTableMeta(entity);
    expect(byName(runtime.columns)).toEqual(byName(migration.columns));
    expect(byName(runtime.indexes)).toEqual(byName(migration.indexes));
  });
});

describe("declared defaults and types reach the column", () => {
  test.each([
    ["title", { defaultSql: "'untitled'" }],
    ["active", { defaultSql: "true" }],
    ["status", { defaultSql: "'open'" }],
    ["attempt", { defaultSql: "1" }],
    ["bytes", { defaultSql: "0" }],
    ["rate", { defaultSql: "1.5", pgType: "numeric(6,4)", notNull: true }],
    ["meta", { defaultSql: "'{}'::jsonb" }],
    ["postings", { defaultSql: "'[]'::jsonb", notNull: true }],
    ["settings", { defaultSql: "'{}'::jsonb" }],
    ["lines", { defaultSql: "'[]'::jsonb" }],
  ])("%s", (name, expected) => {
    expect(columnOf(deriveEntityTableMeta(withDefaults), name)).toMatchObject(expected);
  });
});

describe("soft delete narrows unique indexes to living rows", () => {
  const meta = deriveEntityTableMeta(withSoftDelete);

  test("adds its column and keeps every declared index", () => {
    expect(meta.columns.map(({ name }) => name)).toContain("deleted_at");
    expect(meta.indexes.length).toBeGreaterThanOrEqual(3);
  });

  test("a unique index gets the predicate", () => {
    const index = indexEndingWith(meta, "_owner_id_status_unique");
    expect(index?.unique).toBe(true);
    expect(index?.whereSql).toBe('"is_deleted" = false');
  });

  test("a declared where stays unchanged", () => {
    expect(indexEndingWith(meta, "open_title_unique")?.whereSql).toBe("status = 'open'");
  });

  test("a non-unique index gets none", () => {
    const index = indexEndingWith(meta, "_owner_id_idx");
    expect(index?.name).toBe("read_lockstep_probe_sd_owner_id_idx");
    expect(index?.unique).toBeUndefined();
    expect(index?.whereSql).toBeUndefined();
  });
});

describe("a lookupable field gets a blind-index column and its own indexes", () => {
  test("nullable column, lookup index and unique counterpart", () => {
    const meta = deriveEntityTableMeta(withLookup);
    expect(columnOf(meta, "email_bidx")).toEqual({
      name: "email_bidx",
      pgType: "text",
      notNull: false,
    });
    expect(meta.indexes.map(({ name }) => name)).toContain(
      "read_lockstep_probe_bidx_email_bidx_idx",
    );
    const counterpart = indexEndingWith(meta, "_tenant_slug_email_unique_bidx");
    expect(counterpart?.unique).toBe(true);
    expect(counterpart?.columns).toEqual(["tenant_slug", "email_bidx"]);
  });

  // Without the soft-delete part a deleted row would block its value for a new one.
  test.each([
    ["without soft delete", withLookup, undefined, '"email_bidx" IS NOT NULL'],
    [
      "with soft delete",
      withLookupAndSoftDelete,
      '"is_deleted" = false',
      '"email_bidx" IS NOT NULL AND "is_deleted" = false',
    ],
  ])("%s: predicates of both unique indexes", (_name, entity, plaintextWhere, blindWhere) => {
    const meta = deriveEntityTableMeta(entity);
    const plaintext = indexEndingWith(meta, "_tenant_slug_email_unique");
    expect(plaintext?.unique).toBe(true);
    expect(plaintext?.whereSql).toBe(plaintextWhere);
    expect(indexEndingWith(meta, "_tenant_slug_email_unique_bidx")?.whereSql).toBe(blindWhere);
  });
});

test("a single-value reference field is indexed", () => {
  const names = deriveEntityTableMeta(withReferences).indexes.map(({ name }) => name);
  expect(names).toContain("read_lockstep_refs_property_id_idx");
});
