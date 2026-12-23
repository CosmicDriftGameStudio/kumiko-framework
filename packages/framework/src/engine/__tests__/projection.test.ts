import { describe, expect, test } from "bun:test";
import type { ProjectionDefinition } from "@cosmicdrift/kumiko-types/projection";
import { integer, type SchemaTable, table, uuid } from "../../db/dialect.ts";

import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import { textEntity } from "./boot-fixtures.ts";

// Throwaway Drizzle table reused across these tests. The runtime-behaviour of
// the projection itself (apply, TX semantics) is covered by the MietNomade
// integration suite; this file focuses on the registrar/registry contracts
// that fire BEFORE any write happens.
const testTable = table("test_projection", {
  id: uuid("id").primaryKey(),
  count: integer("count").notNull().default(0),
}) as unknown as SchemaTable;

function exampleEntity(name = "unit") {
  return textEntity("unit", ["name"], name);
}

function exampleProjection(overrides: Partial<ProjectionDefinition> = {}): ProjectionDefinition {
  return {
    name: "units-per-property",
    source: "unit",
    table: testTable,
    apply: {},
    ...overrides,
  };
}

function unitFeature(...projections: ProjectionDefinition[]) {
  return defineFeature("test", (r) => {
    r.entity(exampleEntity());
    for (const projection of projections) r.projection(projection);
  });
}

// r.entity registers an implicit projection per entity; these tests are about explicit ones.
const explicitFor = (registry: ReturnType<typeof createRegistry>, source: string) =>
  registry.getProjectionsForSource(source).filter((p) => !p.isImplicit);

describe("r.projection() — registration", () => {
  test("stores the projection on the FeatureDefinition", () => {
    const feature = unitFeature(exampleProjection());
    expect(feature.projections["units-per-property"]).toBeDefined();
    expect(feature.projections["units-per-property"]?.source).toBe("unit");
  });

  test("rejects duplicate projection names within the same feature", () => {
    expect(() => unitFeature(exampleProjection(), exampleProjection())).toThrow(
      /already registered/,
    );
  });

  test.each(["units_per_property", "UnitsPerProperty"])(
    "rejects the non-kebab-case projection name %s",
    (name) => {
      expect(() => unitFeature(exampleProjection({ name }))).toThrow(/kebab-case/);
    },
  );

  test("accepts kebab-case projection names", () => {
    expect(() => unitFeature(exampleProjection({ name: "units-per-property" }))).not.toThrow();
  });
});

describe("createRegistry — projection indexing", () => {
  test("indexes projections by source entity for O(1) lookup", () => {
    const registry = createRegistry([unitFeature(exampleProjection())]);
    const byUnit = explicitFor(registry, "unit");
    expect(byUnit).toHaveLength(1);
    expect(byUnit[0]?.source).toBe("unit");
  });

  test("returns empty list for entities with no explicit projections", () => {
    const registry = createRegistry([unitFeature()]);
    expect(explicitFor(registry, "unit")).toHaveLength(0);
  });

  test("fans out a multi-source projection to each entity's index", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(exampleEntity("unit"));
      r.entity({ ...exampleEntity("lease"), name: "lease" });
      r.projection(exampleProjection({ name: "combined", source: ["unit", "lease"] }));
    });
    const registry = createRegistry([feature]);
    expect(explicitFor(registry, "unit")).toHaveLength(1);
    expect(explicitFor(registry, "lease")).toHaveLength(1);
  });

  test("boot-validates source entity — typos must fail loudly", () => {
    // Unregistered sources are allowed for domain-event apply-keys, so this typo has to hit
    // the "not registered and no domain-event apply-keys" branch.
    const feature = unitFeature(exampleProjection({ source: "unti" }));
    expect(() => createRegistry([feature])).toThrow(/unti/);
    expect(() => createRegistry([feature])).toThrow(/no domain-event apply-keys/);
  });

  test("boot-validates apply-keys against the source's event types", () => {
    const feature = unitFeature(exampleProjection({ apply: { "unit.creatd": async () => {} } }));
    expect(() => createRegistry([feature])).toThrow(/apply handler for "unit\.creatd"/);
  });

  test("accepts all four auto-generated event-type apply-keys", () => {
    const apply = {
      "unit.created": async () => {},
      "unit.updated": async () => {},
      "unit.deleted": async () => {},
      "unit.restored": async () => {},
    };
    const feature = unitFeature(exampleProjection({ apply }));
    expect(() => createRegistry([feature])).not.toThrow();
  });

  test("exposes all projections via getAllProjections", () => {
    const feature = unitFeature(exampleProjection(), exampleProjection({ name: "other" }));
    const registry = createRegistry([feature]);
    const explicit = [...registry.getAllProjections().values()].filter((p) => !p.isImplicit);
    expect(explicit).toHaveLength(2);
  });

  test("accepts the same short projection name from two features", () => {
    const a = defineFeature("a", (r) => {
      r.entity(exampleEntity());
      r.projection(exampleProjection({ name: "shared" }));
    });
    const b = defineFeature("b", (r) => {
      r.entity({ ...exampleEntity("unit2"), name: "unit2" });
      r.projection(exampleProjection({ name: "shared", source: "unit2" }));
    });
    // Feature-prefix qualification keeps the two apart.
    expect(() => createRegistry([a, b])).not.toThrow();
  });
});
