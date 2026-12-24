import { describe, expect, test } from "bun:test";
import { defineFeature } from "../../engine/define-feature.ts";
import { createEntity } from "../../engine/factories.ts";
import { createRegistry } from "../../engine/registry.ts";
import type { FeatureDefinition } from "../../engine/types/index.ts";
import { collectTableMetas } from "../collect-table-metas.ts";
import {
  extractTableName,
  integer,
  jsonb,
  type SchemaTable,
  table,
  text,
  uniqueIndex,
  uuid,
} from "../dialect.ts";
import { entityTableFromRegistry } from "../entity-table-from-registry.ts";
import { defineUnmanagedTable } from "../entity-table-meta.ts";
import { enumerateFeatureTableSources } from "../feature-table-sources.ts";
import { buildBaseColumns, buildEntityTable } from "../table-builder.ts";
import { requireEntityTableMeta } from "../table-introspection.ts";
import { tableToMeta } from "../table-push.ts";
import { idColumn, plainText, requiredText } from "./unit-stage.ts";

const fixture = { reason: "test fixture" };

function textEntity(name: string, tableName: string, fieldNames: readonly string[] = ["name"]) {
  const fields = Object.fromEntries(fieldNames.map((field) => [field, requiredText]));
  return createEntity({ name, table: tableName, fields });
}

const unit = createEntity({ name: "unit", table: "read_units", fields: { name: plainText } });
const unitFeature = defineFeature("housing", (r) => {
  r.entity(unit);
});

const idStore = (tableName: string) => defineUnmanagedTable({ tableName, columns: [idColumn] });
const storeFeature = (name: string, tableName: string) =>
  defineFeature(name, (r) => {
    r.storeTable(idStore(tableName), fixture);
  });

const projectionTable = (tableName: string, columns: Parameters<typeof table>[1]) =>
  table(tableName, { id: uuid("id").primaryKey(), ...columns });

/** A feature with the unit entity and one projection writing into `target`. */
const projectionFeature = (target: SchemaTable, source = unit) =>
  defineFeature(`with-${source.name}`, (r) => {
    r.entity(source);
    r.projection({ name: "unit-extra", source: source.name, table: target, apply: {} });
  });

const namesOf = (metas: ReturnType<typeof collectTableMetas>) =>
  metas.map(({ tableName }) => tableName);

describe("collectTableMetas", () => {
  test("collects entity, projection, multi-stream projection and store tables", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(unit);
      r.projection({
        name: "unit-counters",
        source: "unit",
        table: projectionTable("read_unit_counters", { count: integer("count").notNull() }),
        apply: {},
      });
      r.multiStreamProjection({
        name: "unit-audit",
        table: projectionTable("read_unit_audit", { detail: text("detail") }),
        apply: { "unit.created": async () => {} },
      });
      // Side effects only, so there is no table to collect.
      r.multiStreamProjection({ name: "unit-notify", apply: { "unit.created": async () => {} } });
      r.storeTable(idStore("unit_cache"), fixture);
      r.storeTable(idStore("store_unit_log"), fixture);
    });

    expect(namesOf(collectTableMetas([feature])).sort()).toEqual([
      "read_unit_audit",
      "read_unit_counters",
      "read_units",
      "store_unit_log",
      "unit_cache",
    ]);
  });

  test("a projection into the entity table is collected once", () => {
    const entityTable = buildEntityTable(unit) as unknown as SchemaTable;
    const names = namesOf(collectTableMetas([projectionFeature(entityTable)]));
    expect(names.filter((name) => name === "read_units")).toHaveLength(1);
  });

  test("throws when two projections declare one table with diverging columns", () => {
    const counting = projectionTable("read_conflict", { count: integer("count").notNull() });
    const labelling = projectionTable("read_conflict", { label: text("label").notNull() });
    const features = [
      projectionFeature(counting),
      projectionFeature(labelling, { ...unit, name: "thing", table: "read_things" }),
    ];
    expect(() => collectTableMetas(features)).toThrow(/read_conflict.*diverging/);
  });

  test("throws when a projection table carries no EntityTableMeta", () => {
    // A table object that was not built by Kumiko.
    const foreign = { tableName: "read_broken" } as unknown as SchemaTable;
    expect(() => collectTableMetas([projectionFeature(foreign)])).toThrow(/no EntityTableMeta/);
  });

  test("throws naming both origins when two features register the same store table", () => {
    const features = [storeFeature("alpha", "shared_cache"), storeFeature("beta", "shared_cache")];
    const store = 'storeTable "shared_cache"';
    expect(() => collectTableMetas(features)).toThrow(
      `table "shared_cache" is registered by ${store} (beta) and ${store} (alpha)`,
    );
  });

  test("entity metas carry the event version, defaulting to 1; store metas have none", () => {
    const feature = defineFeature("versions", (r) => {
      r.entity({
        ...textEntity("versioned", "read_versioned"),
        eventVersion: 3,
        eventMigrations: [
          { fromVersion: 1, toVersion: 2, transform: (fields) => ({ ...fields }) },
          { fromVersion: 2, toVersion: 3, transform: (fields) => ({ ...fields }) },
        ],
      });
      r.entity(textEntity("plain", "read_plain"));
      r.storeTable(idStore("version_cache"), fixture);
    });

    const metas = collectTableMetas([feature]);
    const versionOf = (name: string) =>
      metas.find(({ tableName }) => tableName === name)?.entityEventVersion;
    expect(versionOf("read_versioned")).toBe(3);
    expect(versionOf("read_plain")).toBe(1);
    const storeMeta = metas.find(({ tableName }) => tableName === "version_cache");
    expect(Object.keys(storeMeta ?? {})).toContain("columns");
    expect(Object.keys(storeMeta ?? {})).not.toContain("entityEventVersion");
  });
});

describe("collectTableMetas: an entity with its own backing table", () => {
  const richTable = table(
    "read_widgets",
    {
      ...buildBaseColumns(false, "uuid"),
      name: text("name").notNull(),
      tag: jsonb("tag").notNull(), // no entity field declares this one
    },
    (t) => [uniqueIndex("read_widgets_name_unique").on(t.name)],
  );
  const collectWidget = (fieldNames: readonly string[], backingTable: SchemaTable) =>
    collectTableMetas([
      defineFeature("test", (r) => {
        r.entity({ ...textEntity("widget", "read_widgets", fieldNames), backingTable });
      }),
    ]);

  test("its extra column and index reach the meta, which is the backing table's own", () => {
    const [meta] = collectWidget(["name"], richTable);
    expect(meta?.columns.map(({ name }) => name)).toContain("tag");
    expect(meta?.indexes.map(({ name }) => name)).toContain("read_widgets_name_unique");
    const backingMeta = requireEntityTableMeta(richTable, "test");
    expect(meta).toEqual({ ...backingMeta, entityEventVersion: 1 });
  });

  test("throws when the backing table lacks the column of a field", () => {
    const thinTable = buildEntityTable(textEntity("widget", "read_widgets"));
    expect(() => collectWidget(["name", "extra"], thinTable as unknown as SchemaTable)).toThrow(
      /missing column "extra"/,
    );
  });
});

describe("reference data makes system rows readable, in the test push and the boot check", () => {
  const withReferenceData = defineFeature("refdata", (r) => {
    r.entity(unit);
    r.referenceData({ entity: "unit", data: [{ name: "seed" }] });
  });

  test.each<[string, FeatureDefinition, true | undefined]>([
    ["with reference data", withReferenceData, true],
    ["without", unitFeature, undefined],
  ])("%s", (_name, feature, readable) => {
    const pushed = [...createRegistry([feature]).getAllProjections().values()]
      .filter(({ isImplicit }) => isImplicit)
      .map((projection) => tableToMeta(projection.table));
    expect(pushed.map(({ tableName }) => tableName)).toEqual(["read_units"]);
    expect(pushed[0]?.systemRowsReadable).toBe(readable);
    expect(collectTableMetas([feature])[0]?.systemRowsReadable).toBe(readable);
  });
});

// The test stack pushes exactly these; a store table missing here is missing in every e2e run.
describe("enumerateFeatureTableSources", () => {
  test("includes a store table", () => {
    const store = idStore("ftst_probe");
    const feature = defineFeature("probe", (r) => {
      r.storeTable(store, fixture);
    });
    const source = enumerateFeatureTableSources(feature).find(({ origin }) =>
      origin.includes("ftst_probe"),
    );
    expect(source?.table).toBe(store);
  });

  test("is empty for a feature without tables", () => {
    expect(enumerateFeatureTableSources(defineFeature("plain", () => {}))).toEqual([]);
  });
});

describe("entityTableFromRegistry", () => {
  const registry = createRegistry([unitFeature]);

  test("returns the table the registry booted, with its physical name", () => {
    const projection = [...registry.getAllProjections().values()].find(
      ({ isImplicit, source }) => isImplicit && source === "unit",
    );
    const fromRegistry = entityTableFromRegistry(registry, "unit", { ...unit });
    expect(projection?.table).toBeDefined();
    expect<unknown>(fromRegistry).toBe(projection?.table);
    expect(extractTableName(fromRegistry)).toBe("read_units");
  });

  test("derives the table of an entity nobody registered", () => {
    const derived = entityTableFromRegistry(createRegistry([]), "unit", unit);
    expect(extractTableName(derived)).toBe(extractTableName(buildEntityTable(unit)));
  });

  // Taking the first implicit projection instead would write into the wrong table.
  test("ignores the projections of other entities", () => {
    const tenant = textEntity("other", "read_tenants");
    const derived = entityTableFromRegistry(registry, "tenant", tenant);
    expect(extractTableName(derived)).toBe("read_tenants");
  });
});
