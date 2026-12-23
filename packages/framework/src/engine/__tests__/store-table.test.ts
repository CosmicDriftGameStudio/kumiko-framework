// Unit tests for r.storeTable() — declaration-time validation + registry
// aggregation. Post-drizzle-cut merge of the former r.storeTable() (legacy
// Drizzle PgTable) and r.unmanagedTable() (EntityTableMeta) — this file
// absorbs the former unmanaged-table.test.ts coverage under the new name.
// Full DB roundtrip (setupTestStack pushes the table → INSERT / SELECT)
// lives in src/__tests__/store-table.integration.test.ts.

import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import {
  defineUnmanagedTable,
  deriveEntityTableMeta,
  resolveTableName,
} from "../../db/entity-table-meta.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../index.ts";
import { createRegistry } from "../registry.ts";
import { textEntity } from "./boot-fixtures.ts";

const idColumn = { name: "id", pgType: "text" as const, notNull: true, primaryKey: true };
const idTable = (tableName: string) => defineUnmanagedTable({ tableName, columns: [idColumn] });
const probeMeta = idTable("rt_probe");
const probeMetaTwo = idTable("rt_probe_two");
// Plain literal meta bypasses defineUnmanagedTable, so the registration guard has to catch it.
const literalMeta = (tableName: string) => ({
  tableName,
  columns: [idColumn],
  source: "unmanaged" as const,
  indexes: [],
});

type Meta = Parameters<FeatureRegistrar<"probe">["storeTable"]>[0];
type Options = Parameters<FeatureRegistrar<"probe">["storeTable"]>[1];

const storing = (name: string, meta: Meta, options: Options) =>
  defineFeature(name, (r) => {
    r.storeTable(meta, options);
  });
const probe =
  (meta: Meta, reason = "test") =>
  () =>
    storing("probe", meta, { reason });
const holding = (name: string, entity: EntityDefinition) =>
  defineFeature(name, (r) => {
    r.entity(entity);
  });

describe("r.storeTable — declaration", () => {
  test.each<[string, () => unknown, RegExp]>([
    ["an invalid table name", () => probe(idTable("BadName"))(), /must be a valid identifier/],
    ["an empty reason", probe(probeMeta, ""), /options\.reason must be a non-empty string/],
    [
      "a whitespace-only reason",
      probe(probeMeta, "   "),
      /options\.reason must be a non-empty string/,
    ],
    [
      "an EntityTableMeta whose source is not 'unmanaged'",
      () =>
        probe(
          deriveEntityTableMeta(textEntity("rt-probe-managed", ["name"], "rt_probe_managed")),
        )(),
      /requires source: "unmanaged"/,
    ],
    [
      "a table name with the reserved read_ prefix",
      () => idTable("read_rt_probe"),
      /the "read_" prefix is reserved/,
    ],
    [
      "a plain literal meta with the reserved read_ prefix",
      probe(literalMeta("read_rt_probe")),
      /the "read_" prefix is reserved/,
    ],
    [
      "a plain literal meta with the framework kumiko_ prefix",
      probe(literalMeta("kumiko_rt_probe")),
      /the "kumiko_" prefix is reserved/,
    ],
  ])("rejects %s", (_case, build, message) => {
    expect(build).toThrow(message);
  });

  test("rejects duplicate registrations within one feature", () => {
    expect(() =>
      defineFeature("probe", (r) => {
        r.storeTable(probeMeta, { reason: "test" });
        r.storeTable(probeMeta, { reason: "test" });
      }),
    ).toThrow(/already registered/);
  });

  test("accepts valid registration and stores meta + reason", () => {
    const reason = "read-side projection of an event-stream";
    const feature = storing("probe", probeMeta, { reason });
    expect(feature.storeTables).toHaveProperty("rt_probe");
    expect(feature.storeTables["rt_probe"]?.reason).toBe(reason);
    expect(feature.storeTables["rt_probe"]?.meta).toBe(probeMeta);
  });

  test("two store tables on one feature register under their tableName", () => {
    const feature = defineFeature("dual", (r) => {
      r.storeTable(probeMeta, { reason: "one" });
      r.storeTable(probeMetaTwo, { reason: "two" });
    });
    expect(Object.keys(feature.storeTables).sort()).toEqual(["rt_probe", "rt_probe_two"]);
  });

  test("absent storeTables on a feature is ok", () => {
    expect(defineFeature("plain", () => {}).storeTables).toEqual({});
  });
});

describe("createRegistry — storeTable aggregation", () => {
  test("aggregates store tables across features and tags featureName", () => {
    const all = createRegistry([
      storing("billing", probeMeta, { reason: "external API cache" }),
      storing("inventory", probeMetaTwo, { reason: "imported pre-ES" }),
    ]).getAllStoreTables();

    expect(all.size).toBe(2);
    expect(all.get("rt_probe")?.featureName).toBe("billing");
    expect(all.get("rt_probe")?.reason).toBe("external API cache");
    expect(all.get("rt_probe_two")?.featureName).toBe("inventory");
  });

  // Two features sharing a physical tableName would race two CREATE TABLE statements.
  test("rejects cross-feature tableName collisions at boot", () => {
    const featA = storing("a", probeMeta, { reason: "first" });
    const featB = storing("b", probeMeta, { reason: "second" });
    expect(() => createRegistry([featA, featB])).toThrow(
      /Store-table "rt_probe" registered by both feature "a" and "b"/,
    );
  });

  test("two features with distinct tableNames register cleanly", () => {
    const featA = storing("a", probeMeta, { reason: "first" });
    const featB = storing("b", probeMetaTwo, { reason: "second" });
    expect(() => createRegistry([featA, featB])).not.toThrow();
  });

  test("rejects a store-table that collides with an entity's physical name", () => {
    // A `table` override without read_: the default name carries read_, which storeTable rejects.
    const widget = textEntity("widget", ["name"], "shop_widgets");
    // The DDL path derives table names without a feature prefix: pin that physical name.
    const physical = resolveTableName("widget", widget, undefined);
    const entityFeature = holding("shop", widget);
    const tableFeature = storing("other", idTable(physical), { reason: "clash" });

    // Entity registered first, then the colliding store table.
    expect(() => createRegistry([entityFeature, tableFeature])).toThrow(
      new RegExp(`Store-table "${physical}".*collides with the physical table of entity "widget"`),
    );

    // Order-independent: store table registered first, then the entity.
    expect(() => createRegistry([tableFeature, entityFeature])).toThrow(
      new RegExp(`Entity "widget".*collides with r.storeTable\\("${physical}"\\)`),
    );
  });
});

describe("createRegistry — entity physical-table collisions use the DDL table name", () => {
  const thing = (name: string, table?: string) =>
    createEntity({
      name,
      ...(table && { table }),
      fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
    });

  test("an explicit tableName equal to another feature's derived table name is rejected", () => {
    const widget = thing("widget");
    const derived = resolveTableName("widget", widget, undefined);
    const shop = holding("shop", widget);
    const other = holding("other", thing("gadget", derived));

    expect(() => createRegistry([shop, other])).toThrow(
      new RegExp(
        `Entity "gadget" \\(feature "other"\\) has physical table "${derived}" which collides with entity "widget" \\(feature "shop"\\)`,
      ),
    );
  });

  test("the same explicit tableName in two features is rejected", () => {
    const featA = holding("a", thing("firstThing", "shared_things"));
    const featB = holding("b", thing("secondThing", "shared_things"));
    expect(() => createRegistry([featA, featB])).toThrow(
      /Entity "secondThing".*collides with entity "firstThing" \(feature "a"\)/,
    );
  });

  test("distinct table names across features still register", () => {
    const featA = holding("a", thing("firstThing"));
    const featB = holding("b", thing("secondThing"));
    expect(() => createRegistry([featA, featB])).not.toThrow();
  });
});

describe("createRegistry — store tables with PII-annotated fields", () => {
  const piiEntity = createEntity({
    name: "rt-pii-probe",
    table: "rt_pii_probe",
    fields: {
      userId: createTextField({ required: true, personal: false, reason: "test_fixture" }),
      ip: createTextField({ personal: { of: "userId" }, find: "none" }),
    },
  });
  const piiMeta = deriveEntityTableMeta(piiEntity, { source: "unmanaged" });
  const registering = (meta: Meta, options: Options) => () =>
    createRegistry([storing("probe", meta, options)]);

  test("deriveEntityTableMeta records the subject-annotated field names", () => {
    expect(piiMeta.piiSubjectFields).toEqual(["ip"]);
  });

  test("rejects a PII-carrying store table without piiEncryptedOnWrite", () => {
    expect(registering(piiMeta, { reason: "direct-write store" })).toThrow(
      /has PII-annotated fields \(ip\) but direct writes bypass the executor's PII encryption/,
    );
  });

  test("accepts it once the feature declares piiEncryptedOnWrite", () => {
    const options: Options = { reason: "direct-write store", piiEncryptedOnWrite: true };
    expect(registering(piiMeta, options)).not.toThrow();
  });

  test("a PII-free store table needs no declaration", () => {
    expect(registering(probeMeta, { reason: "plain store" })).not.toThrow();
  });
});
