// r.extendEntityProjection — registrar/registry contracts. The runtime rebuild-replay
// behaviour is proven in custom-fields/__tests__/custom-fields.integration.test.ts.

import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { buildEntityTable } from "../../db/table-builder.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import { textEntity } from "./boot-fixtures.ts";

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];
type Extension = Parameters<Registrar["extendEntityProjection"]>[1];

const exampleEntity = (table = "unit") => textEntity("unit", ["name"], table);
const noopApply = async (): Promise<void> => {};
const derivedRowId = (source: { readonly aggregateId: string }): string => source.aggregateId;
const otherDerivedRowId = (source: { readonly aggregateId: string }): string => source.aggregateId;

const defineEvent = (r: Registrar, name: string) =>
  r.defineEvent(name, z.object({ fieldKey: z.string() }), { piiFields: "none" });

type Options = Omit<Extension, "apply">;

/** Extends "unit" with one apply handler for a fresh domain event. */
function extend(r: Registrar, extension: Options = {}, event = "custom-field-set") {
  const setEvent = defineEvent(r, event);
  r.extendEntityProjection("unit", { ...extension, apply: { [setEvent.name]: noopApply } });
}

const withUnit = (setup: (r: Registrar) => void) =>
  defineFeature("test", (r) => {
    r.entity(exampleEntity());
    setup(r);
  });
const unitProjection = (feature: ReturnType<typeof defineFeature>) =>
  createRegistry([feature]).getAllProjections().get("test:projection:unit-entity");

describe("r.extendEntityProjection — registration", () => {
  test("merges apply keys + extraSources into the implicit projection", () => {
    const feature = withUnit((r) => extend(r, { sources: ["field-definition"] }));
    const projection = unitProjection(feature);
    expect(projection).toBeDefined();
    expect(projection?.apply["test:event:custom-field-set"]).toBe(noopApply);
    expect(projection?.apply["unit.created"]).toBeDefined();
    expect(projection?.extraSources).toEqual(["field-definition"]);
    expect(projection?.source).toBe("unit");
  });

  test("extension source equal to the entity name is not duplicated into extraSources", () => {
    const feature = withUnit((r) => extend(r, { sources: ["unit"] }));
    expect(unitProjection(feature)?.extraSources).toBeUndefined();
  });

  test("rowIdOf maps each of the extension's sources into extraSourceRowIds", () => {
    const sources = ["field-definition", "other-stream"];
    const feature = withUnit((r) => extend(r, { sources, rowIdOf: derivedRowId }));
    expect(unitProjection(feature)?.extraSourceRowIds).toEqual({
      "field-definition": derivedRowId,
      "other-stream": derivedRowId,
    });
  });

  test("no extraSourceRowIds on the definition when no extension declares rowIdOf", () => {
    const feature = withUnit((r) => extend(r, { sources: ["field-definition"] }));
    expect(unitProjection(feature)?.extraSourceRowIds).toBeUndefined();
  });

  test("auto-verb of a registered extraSources entity is a valid apply-key", () => {
    const feature = withUnit((r) => {
      r.entity({ ...exampleEntity("field_definitions"), name: "field-definition" });
      r.extendEntityProjection("unit", {
        sources: ["field-definition"],
        apply: { "field-definition.deleted": noopApply },
      });
    });
    expect(unitProjection(feature)?.apply["field-definition.deleted"]).toBe(noopApply);
  });

  test("registration order is free: extension before r.entity in the same feature", () => {
    const feature = defineFeature("test", (r) => {
      extend(r);
      r.entity(exampleEntity());
    });
    expect(unitProjection(feature)?.apply["test:event:custom-field-set"]).toBe(noopApply);
  });

  test("empty apply throws at registration time", () => {
    expect(() => withUnit((r) => r.extendEntityProjection("unit", { apply: {} }))).toThrow(
      /no apply handlers/,
    );
  });
});

describe("r.extendEntityProjection — registry-build validation", () => {
  const sources = ["field-definition"];
  const applyKey = (r: Registrar, key: string) =>
    r.extendEntityProjection("unit", { apply: { [key]: noopApply } });

  test.each<[string, (r: Registrar) => void, RegExp]>([
    [
      "unknown entity",
      (r) => {
        const setEvent = defineEvent(r, "custom-field-set");
        r.extendEntityProjection("typo-entity", { apply: { [setEvent.name]: noopApply } });
      },
      /no r\.entity/,
    ],
    ["apply-key collision with a lifecycle apply", (r) => applyKey(r, "unit.created"), /collides/],
    [
      "apply-key collision between two extensions",
      (r) => {
        const setEvent = defineEvent(r, "custom-field-set");
        applyKey(r, setEvent.name);
        applyKey(r, setEvent.name);
      },
      /collides/,
    ],
    [
      "unknown apply-key (neither auto-verb nor domain event)",
      (r) => applyKey(r, "customField.set"),
      /no such event/,
    ],
    [
      "rowIdOf without sources",
      (r) => extend(r, { rowIdOf: derivedRowId }),
      /rowIdOf without `sources`/,
    ],
    [
      "rowIdOf on the entity's own stream",
      (r) => extend(r, { sources: ["unit"], rowIdOf: derivedRowId }),
      /own stream "unit"/,
    ],
    [
      "a source shared with a different rowIdOf",
      (r) => {
        extend(r, { sources, rowIdOf: derivedRowId }, "first-set");
        extend(r, { sources, rowIdOf: otherDerivedRowId }, "second-set");
      },
      /ambiguous/,
    ],
    [
      "a source shared with an extension lacking rowIdOf",
      (r) => {
        extend(r, { sources }, "first-set");
        extend(r, { sources, rowIdOf: derivedRowId }, "second-set");
      },
      /ambiguous/,
    ],
  ])("%s fails at registry build", (_case, setup, message) => {
    const feature = withUnit(setup);
    expect(() => createRegistry([feature])).toThrow(message);
  });
});

describe("explicit r.projection on the entity table", () => {
  const unitEntity = exampleEntity();
  const unitTable = buildEntityTable(unitEntity);
  type Apply = () => Promise<void>;

  /** A projection of "unit-closed" next to the implicit one of the unit entity. */
  function explicit(
    apply: Record<string, Apply>,
    extra?: (r: Registrar, closed: string) => void,
    table = unitTable,
    source: string | string[] = "unit",
  ) {
    return defineFeature("test", (r) => {
      r.entity(unitEntity);
      const closed = r.defineEvent("unit-closed", z.object({}), { piiFields: "none" }).name;
      extra?.(r, closed);
      for (const [name, fn] of Object.entries(apply)) {
        r.projection({ name, source, table, apply: { [closed]: fn } });
      }
    });
  }
  const closedApply = (feature: ReturnType<typeof defineFeature>) =>
    unitProjection(feature)?.apply["test:event:unit-closed"];

  test("merges apply and foreign sources into the implicit projection", () => {
    const fnA = async (): Promise<void> => {};
    const sources = ["unit", "other-agg"];
    const projection = unitProjection(
      explicit({ "unit-status": fnA }, undefined, unitTable, sources),
    );
    expect(projection?.apply["test:event:unit-closed"]).toBe(fnA);
    expect(projection?.extraSources).toContain("other-agg");
    expect(projection?.extraSources).not.toContain("unit");
  });

  test("same key on two explicit projections runs both in registration order", async () => {
    const calls: string[] = [];
    const record = (call: string) => async () => {
      calls.push(call);
    };
    const merged = closedApply(
      explicit({ "unit-status-a": record("a"), "unit-status-b": record("b") }),
    );
    expect(merged).toBeDefined();
    // The test applies ignore their arguments, so no event or transaction is needed.
    await Reflect.apply(merged ?? noopApply, undefined, []);
    expect(calls).toEqual(["a", "b"]);
  });

  test("an extendEntityProjection key wins over the same key on an explicit projection", () => {
    const extFn = async (): Promise<void> => {};
    const feature = explicit({ "unit-status": async () => {} }, (r, closed) =>
      r.extendEntityProjection("unit", { apply: { [closed]: extFn } }),
    );
    expect(closedApply(feature)).toBe(extFn);
  });

  test("a projection on another table is not merged", () => {
    const otherTable = buildEntityTable({ ...exampleEntity("other_units"), name: "other-unit" });
    const feature = explicit({ "other-status": async () => {} }, undefined, otherTable);
    expect(closedApply(feature)).toBeUndefined();
  });
});
