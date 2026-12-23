// Unit tests for entity.indexes — composite/unique-index API.
//
// Previously, apps had to maintain a separate hand-written pgTable definition
// for unique indexes spanning multiple columns, breaking the single source of
// truth and making schema drift likely. With entity.indexes, authors declare
// the constraint in the EntityDefinition; buildEntityTable renders it via
// uniqueIndex/index.

import { describe, expect, test } from "bun:test";
import {
  createBooleanField,
  createEntity,
  createReferenceField,
  createTextField,
  defineFeature,
  type EntityDefinition,
  validateBoot,
} from "../../engine/index.ts";
import { buildEntityTable } from "../table-builder.ts";

const TEXT = createTextField({ personal: false, reason: "test_fixture" });
const REQUIRED_TEXT = createTextField({ required: true, personal: false, reason: "test_fixture" });

type Indexes = NonNullable<EntityDefinition["indexes"]>;
type IndexRow = ReturnType<typeof indexesOf>[number];

function indexesOf(entity: EntityDefinition) {
  const table = buildEntityTable(entity) as unknown as {
    indexes: ReadonlyArray<{ name: string; columns: readonly string[]; unique?: boolean }>;
  };
  return table.indexes.map((i) => ({
    name: i.name,
    unique: i.unique === true,
    columns: [...i.columns],
  }));
}

describe("buildEntityTable — entity.indexes", () => {
  test.each<[string, Parameters<typeof createEntity>[0] & { indexes: Indexes }, IndexRow]>([
    [
      "composite unique index is recorded as unique=true",
      {
        name: "config-value",
        fields: { key: REQUIRED_TEXT, userId: TEXT },
        indexes: [{ unique: true, columns: ["key", "tenantId", "userId"] }],
      },
      {
        name: "read_config_values_key_tenant_id_user_id_unique",
        unique: true,
        columns: ["key", "tenant_id", "user_id"],
      },
    ],
    [
      "composite non-unique index is recorded as unique=false",
      {
        name: "session",
        fields: { startedAt: TEXT, endedAt: TEXT },
        indexes: [{ columns: ["startedAt", "endedAt"] }],
      },
      {
        name: "read_sessions_started_at_ended_at_idx",
        unique: false,
        columns: ["started_at", "ended_at"],
      },
    ],
    [
      "custom name override is respected",
      {
        name: "page",
        fields: { slug: REQUIRED_TEXT },
        indexes: [{ unique: true, columns: ["slug"], name: "my_custom_idx" }],
      },
      { name: "my_custom_idx", unique: true, columns: ["slug"] },
    ],
  ])("%s", (_name, definition, expected) => {
    expect(indexesOf(createEntity(definition)).find((i) => i.name === expected.name)).toEqual(
      expected,
    );
  });

  test("an index where that is not a sql expression throws instead of building a full index", () => {
    const entity = createEntity({
      name: "page",
      softDelete: true,
      fields: { slug: REQUIRED_TEXT },
      indexes: [{ unique: true, columns: ["slug"], where: "slug IS NOT NULL" }],
    });
    expect(() => buildEntityTable(entity)).toThrow(/index "[^"]+": where must be a sql/);
  });

  test("without indexes — no additional indexes, no error", () => {
    const entity = createEntity({ name: "widget", fields: { title: TEXT } });
    expect(() => buildEntityTable(entity)).not.toThrow();
  });

  test("Columns that do not have a DB column (multi-files) are caught by the boot validator", () => {
    const entity = createEntity({
      name: "widget",
      fields: { attachments: { type: "files" } as never },
      indexes: [{ columns: ["attachments"] }],
    });
    // buildEntityTable silently skips missing columns; only the boot validator throws.
    expect(() => buildEntityTable(entity)).not.toThrow();
    const feature = defineFeature("widgetFeature", (r) => {
      r.entity(entity);
    });
    expect(() => validateBoot([feature])).toThrow(/multi-value field/);
  });
});

describe("buildEntityTable — base column indexes", () => {
  test("a base time column maps to its snake_case column", () => {
    const entity = createEntity({
      name: "timelineCase",
      fields: { status: TEXT },
      indexes: [{ columns: ["tenantId", "status", "insertedAt"] }],
    });
    const index = indexesOf(entity).find(
      (i) => i.columns.join(",") === "tenant_id,status,inserted_at",
    );
    expect(index?.unique).toBe(false);
  });
});

describe("validateBoot — entity.indexes", () => {
  const featureWith = (indexes: Indexes, softDelete = false) =>
    defineFeature("widgetFeature", (r) => {
      r.entity({
        ...(softDelete && { softDelete: true }),
        name: "widget",
        fields: { title: TEXT, key: REQUIRED_TEXT, archived: createBooleanField({}) },
        indexes,
      });
    });

  test.each<[string, Indexes, RegExp]>([
    ["a typo in a column name", [{ columns: ["titel"] }], /does not match any field/],
    ["an empty column list", [{ columns: [] as never }], /empty columns list/],
    ["a single-column index on tenantId alone", [{ columns: ["tenantId"] }], /redundant/],
  ])("%s throws", (_name, indexes, error) => {
    expect(() => validateBoot([featureWith(indexes)])).toThrow(error);
  });

  test.each<[string, Indexes]>([
    // A UNIQUE index on tenantId alone is a 1:1 constraint, not a redundant read index;
    // without this case the `&& !def.unique` branch could silently disappear.
    ["a single-column UNIQUE on tenantId", [{ unique: true, columns: ["tenantId"] }]],
    ["a composite unique index with tenantId", [{ unique: true, columns: ["key", "tenantId"] }]],
    ["an index on base columns", [{ columns: ["tenantId", "version"] }]],
    [
      "row-meta time columns in indexes",
      [{ columns: ["tenantId", "insertedAt"] }, { columns: ["tenantId", "key", "modifiedAt"] }],
    ],
  ])("%s is allowed", (_name, indexes) => {
    expect(() => validateBoot([featureWith(indexes)])).not.toThrow();
  });

  test("deletedAt is a base column only on softDelete entities", () => {
    const indexes: Indexes = [{ columns: ["tenantId", "deletedAt"] }];
    expect(() => validateBoot([featureWith(indexes)])).toThrow(/does not match any field/);
    expect(() => validateBoot([featureWith(indexes, true)])).not.toThrow();
  });
});

describe("buildEntityTable — reference field indexes", () => {
  const lease = createEntity({
    name: "lease",
    fields: {
      propertyId: createReferenceField({ entity: "property" }),
      tagIds: createReferenceField({ entity: "tag", multiple: true }),
      ownerId: createReferenceField({ entity: "owner" }),
      title: TEXT,
    },
    indexes: [{ columns: ["ownerId", "title"] }],
  });
  const indexes = indexesOf(lease);

  test("a single-value reference field gets its own index", () => {
    const index = indexes.find((i) => i.name === "read_leases_property_id_idx");
    expect(index).toMatchObject({ unique: false, columns: ["property_id"] });
  });

  test("a multi-value reference field is not indexed", () => {
    expect(indexes.some((i) => i.name.endsWith("_tag_ids_idx"))).toBe(false);
  });

  test("a field that leads a declared index gets no extra index", () => {
    const names = indexes.map((i) => i.name);
    expect(names).not.toContain("read_leases_owner_id_idx");
    expect(names).toContain("read_leases_owner_id_title_idx");
  });
});
