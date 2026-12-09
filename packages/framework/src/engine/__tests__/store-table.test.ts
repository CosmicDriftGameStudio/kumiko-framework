// Unit tests for r.storeTable() — declaration-time validation + registry
// aggregation. Post-drizzle-cut merge of the former r.storeTable() (legacy
// Drizzle PgTable) and r.unmanagedTable() (EntityTableMeta) — this file
// absorbs the former unmanaged-table.test.ts coverage under the new name.
// Full DB roundtrip (setupTestStack pushes the table → INSERT / SELECT)
// lives in src/__tests__/store-table.integration.test.ts.

import { describe, expect, test } from "bun:test";
import {
  defineUnmanagedTable,
  deriveEntityTableMeta,
  resolveTableName,
} from "../../db/entity-table-meta.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../index.ts";
import { createRegistry } from "../registry.ts";

const probeMeta = defineUnmanagedTable({
  tableName: "rt_probe",
  columns: [{ name: "id", pgType: "text", notNull: true, primaryKey: true }],
});
const probeMetaTwo = defineUnmanagedTable({
  tableName: "rt_probe_two",
  columns: [{ name: "id", pgType: "text", notNull: true, primaryKey: true }],
});

describe("r.storeTable — declaration", () => {
  test("rejects an invalid table name", () => {
    const badMeta = defineUnmanagedTable({
      tableName: "BadName",
      columns: [{ name: "id", pgType: "text", notNull: true, primaryKey: true }],
    });
    expect(() =>
      defineFeature("probe", (r) => {
        r.storeTable(badMeta, { reason: "test" });
      }),
    ).toThrow(/must be a valid identifier/);
  });

  test("rejects duplicate registrations within one feature", () => {
    expect(() =>
      defineFeature("probe", (r) => {
        r.storeTable(probeMeta, { reason: "test" });
        r.storeTable(probeMeta, { reason: "test" });
      }),
    ).toThrow(/already registered/);
  });

  test("rejects empty reason", () => {
    expect(() =>
      defineFeature("probe", (r) => {
        r.storeTable(probeMeta, { reason: "" });
      }),
    ).toThrow(/options\.reason must be a non-empty string/);
  });

  test("rejects whitespace-only reason", () => {
    expect(() =>
      defineFeature("probe", (r) => {
        r.storeTable(probeMeta, { reason: "   " });
      }),
    ).toThrow(/options\.reason must be a non-empty string/);
  });

  test("rejects an EntityTableMeta whose source is not 'unmanaged'", () => {
    const managedEntity = createEntity({
      name: "rt-probe-managed",
      table: "rt_probe_managed",
      fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
    });
    const managedMeta = deriveEntityTableMeta(managedEntity);
    expect(() =>
      defineFeature("probe", (r) => {
        r.storeTable(managedMeta, { reason: "test" });
      }),
    ).toThrow(/requires source: "unmanaged"/);
  });

  test("rejects a table name with the reserved read_ prefix", () => {
    expect(() =>
      defineUnmanagedTable({
        tableName: "read_rt_probe",
        columns: [{ name: "id", pgType: "text", notNull: true, primaryKey: true }],
      }),
    ).toThrow(/the "read_" prefix is reserved/);
  });

  // Registration guard — plain literal meta bypasses defineUnmanagedTable
  test("r.storeTable rejects a plain literal meta with reserved read_ prefix", () => {
    const literalMeta = {
      tableName: "read_rt_probe",
      columns: [{ name: "id", pgType: "text" as const, notNull: true, primaryKey: true }],
      source: "unmanaged" as const,
      indexes: [],
    };
    expect(() =>
      defineFeature("probe", (r) => {
        r.storeTable(literalMeta, { reason: "test" });
      }),
    ).toThrow(/the "read_" prefix is reserved/);
  });

  test("r.storeTable rejects a plain literal meta with the framework kumiko_ prefix", () => {
    const literalMeta = {
      tableName: "kumiko_rt_probe",
      columns: [{ name: "id", pgType: "text" as const, notNull: true, primaryKey: true }],
      source: "unmanaged" as const,
      indexes: [],
    };
    expect(() =>
      defineFeature("probe", (r) => {
        r.storeTable(literalMeta, { reason: "test" });
      }),
    ).toThrow(/the "kumiko_" prefix is reserved/);
  });

  test("accepts valid registration and stores meta + reason", () => {
    const feature = defineFeature("probe", (r) => {
      r.storeTable(probeMeta, {
        reason: "read-side projection of an event-stream",
      });
    });
    expect(feature.storeTables).toHaveProperty("rt_probe");
    expect(feature.storeTables["rt_probe"]?.reason).toBe("read-side projection of an event-stream");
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
    const feat = defineFeature("plain", () => {
      // no r.storeTable calls
    });
    expect(feat.storeTables).toEqual({});
  });
});

describe("createRegistry — storeTable aggregation", () => {
  test("aggregates store tables across features and tags featureName", () => {
    const featA = defineFeature("billing", (r) => {
      r.storeTable(probeMeta, { reason: "external API cache" });
    });
    const featB = defineFeature("inventory", (r) => {
      r.storeTable(probeMetaTwo, { reason: "imported pre-ES" });
    });

    const registry = createRegistry([featA, featB]);
    const all = registry.getAllStoreTables();

    expect(all.size).toBe(2);
    expect(all.get("rt_probe")?.featureName).toBe("billing");
    expect(all.get("rt_probe")?.reason).toBe("external API cache");
    expect(all.get("rt_probe_two")?.featureName).toBe("inventory");
  });

  test("rejects cross-feature tableName collisions at boot", () => {
    // Two features can't share the same physical tableName — migrate-runner
    // would race two CREATE TABLE statements. Boot-validator catches it.
    const featA = defineFeature("a", (r) => {
      r.storeTable(probeMeta, { reason: "first" });
    });
    const featB = defineFeature("b", (r) => {
      r.storeTable(probeMeta, { reason: "second" });
    });
    expect(() => createRegistry([featA, featB])).toThrow(
      /Store-table "rt_probe" registered by both feature "a" and "b"/,
    );
  });

  test("two features with distinct tableNames register cleanly", () => {
    const featA = defineFeature("a", (r) => {
      r.storeTable(probeMeta, { reason: "first" });
    });
    const featB = defineFeature("b", (r) => {
      r.storeTable(probeMetaTwo, { reason: "second" });
    });
    expect(() => createRegistry([featA, featB])).not.toThrow();
  });

  test("rejects a store-table that collides with an entity's physical name", () => {
    // Custom `table` override without the read_ prefix — resolveTableName's
    // default would carry read_, which r.storeTable now rejects outright, so the
    // collision case needs a table name storeTable can actually register.
    const widget = createEntity({
      name: "widget",
      table: "shop_widgets",
      fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
    });
    // The DDL path derives table names without a feature prefix — pin that physical name.
    const physical = resolveTableName("widget", widget, undefined);
    const clashing = defineUnmanagedTable({
      tableName: physical,
      columns: [{ name: "id", pgType: "text", notNull: true, primaryKey: true }],
    });
    const entityFeature = defineFeature("shop", (r) => {
      r.entity(widget);
    });
    const tableFeature = defineFeature("other", (r) => {
      r.storeTable(clashing, { reason: "clash" });
    });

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
  const textField = () => createTextField({ personal: false, reason: "test_fixture" });

  test("an explicit tableName equal to another feature's derived table name is rejected", () => {
    const widget = createEntity({ name: "widget", fields: { name: textField() } });
    const derived = resolveTableName("widget", widget, undefined);
    const gadget = createEntity({ name: "gadget", table: derived, fields: { name: textField() } });
    const shop = defineFeature("shop", (r) => {
      r.entity(widget);
    });
    const other = defineFeature("other", (r) => {
      r.entity(gadget);
    });

    expect(() => createRegistry([shop, other])).toThrow(
      new RegExp(
        `Entity "gadget" \\(feature "other"\\) has physical table "${derived}" which collides with entity "widget" \\(feature "shop"\\)`,
      ),
    );
  });

  test("the same explicit tableName in two features is rejected", () => {
    const first = createEntity({
      name: "firstThing",
      table: "shared_things",
      fields: { name: textField() },
    });
    const second = createEntity({
      name: "secondThing",
      table: "shared_things",
      fields: { name: textField() },
    });
    const featA = defineFeature("a", (r) => {
      r.entity(first);
    });
    const featB = defineFeature("b", (r) => {
      r.entity(second);
    });

    expect(() => createRegistry([featA, featB])).toThrow(
      /Entity "secondThing".*collides with entity "firstThing" \(feature "a"\)/,
    );
  });

  test("distinct table names across features still register", () => {
    const first = createEntity({ name: "firstThing", fields: { name: textField() } });
    const second = createEntity({ name: "secondThing", fields: { name: textField() } });
    const featA = defineFeature("a", (r) => {
      r.entity(first);
    });
    const featB = defineFeature("b", (r) => {
      r.entity(second);
    });

    expect(() => createRegistry([featA, featB])).not.toThrow();
  });
});

describe("createRegistry — store tables with PII-annotated fields", () => {
  const piiEntity = createEntity({
    name: "rt-pii-probe",
    table: "rt_pii_probe",
    fields: {
      userId: createTextField({ required: true, personal: false, reason: "test_fixture" }),
      ip: createTextField({
        personal: { of: "userId" },
        find: "none",
      }),
    },
  });
  const piiMeta = deriveEntityTableMeta(piiEntity, { source: "unmanaged" });

  test("deriveEntityTableMeta records the subject-annotated field names", () => {
    expect(piiMeta.piiSubjectFields).toEqual(["ip"]);
  });

  test("rejects a PII-carrying store table without piiEncryptedOnWrite", () => {
    const feat = defineFeature("probe", (r) => {
      r.storeTable(piiMeta, { reason: "direct-write store" });
    });
    expect(() => createRegistry([feat])).toThrow(
      /has PII-annotated fields \(ip\) but direct writes bypass the executor's PII encryption/,
    );
  });

  test("accepts it once the feature declares piiEncryptedOnWrite", () => {
    const feat = defineFeature("probe", (r) => {
      r.storeTable(piiMeta, {
        reason: "direct-write store",
        piiEncryptedOnWrite: true,
      });
    });
    expect(() => createRegistry([feat])).not.toThrow();
  });

  test("a PII-free store table needs no declaration", () => {
    const feat = defineFeature("probe", (r) => {
      r.storeTable(probeMeta, { reason: "plain store" });
    });
    expect(() => createRegistry([feat])).not.toThrow();
  });
});
