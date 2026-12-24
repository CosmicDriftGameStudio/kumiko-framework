// Which Input an editable field gets, and with which props.

import { describe, expect, test } from "bun:test";
import {
  buildAppSchema,
  createRegistry,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import type { EntityDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type FieldOverrides, fieldOf, showField, viewField } from "./_render-field-stage.tsx";

const inputFor = (field: FieldOverrides, locale?: string) =>
  showField(viewField(field), { locale }).input();

const price = { field: "price", type: "money", value: 123456 };
const dueAt = { field: "dueAt", type: "date", value: "2026-01-15" };
const spanOfDueAt = { min: "2020-01-01", max: "2026-12-31" };
const spanOfDay = { min: "2026-01-01T00:00:00Z", max: "2026-12-31T23:59:59Z" };

describe("RenderField hands the app locale to the input", () => {
  // Without it the inputs fall back to the browser language and mix up the separators.
  test.each<[string, FieldOverrides, string, object]>([
    ["money under de-DE", price, "de-DE", { kind: "money", locale: "de-DE" }],
    ["money under en-US", price, "en-US", { kind: "money", locale: "en-US" }],
    ["date under de-DE", dueAt, "de-DE", { kind: "date", locale: "de-DE" }],
    [
      "a date with its own dateLocale keeps that one, plus min and max",
      { ...dueAt, ...spanOfDueAt, dateLocale: "en-US" },
      "de-DE",
      { kind: "date", locale: "en-US", ...spanOfDueAt },
    ],
    [
      "a timestamp with min and max",
      { type: "timestamp", ...spanOfDay },
      "de-DE",
      { kind: "timestamp", ...spanOfDay },
    ],
    [
      "a year without thousands separators",
      { type: "number", value: 2021, grouping: false },
      "de-DE",
      { kind: "number", locale: "de-DE", grouping: false },
    ],
  ])("%s", (_name, field, locale, props) => {
    expect(inputFor(field, locale)).toMatchObject(props);
  });
});

describe("RenderField values and formats", () => {
  test.each<[string, FieldOverrides, object]>([
    [
      "a lower-case stored currency code is normalised instead of falling back",
      { type: "money", currency: "EUR", value: { amount: 5, currency: "usd" } },
      { kind: "money", currency: "USD" },
    ],
    [
      "a mixed multiSelect value keeps its string entries",
      { type: "multiSelect", options: ["a", "b"], value: ["a", { id: "b", label: "B" }] },
      { kind: "combobox", multiple: true, value: ["a"] },
    ],
    ["format password", { format: "password", value: "s3cr3t" }, { kind: "password" }],
    ["no format", { value: "s3cr3t" }, { kind: "text" }],
    ["bigInt is integer-only", { type: "bigInt", value: 2021 }, { kind: "number", integer: true }],
  ])("%s", (_name, field, props) => {
    expect(inputFor(field)).toMatchObject(props);
  });

  test("a plain number declares no grouping, a decimal is not integer-only", () => {
    expect(showField(viewField({ type: "number" })).inputOf("number").grouping).toBeUndefined();
    expect(showField(viewField({ type: "decimal" })).inputOf("number").integer).toBeUndefined();
  });

  test("format month reports the picked YYYY-MM string", () => {
    const entity: EntityDefinition = {
      name: "run",
      fields: { period: { type: "text", allowPlaintext: "test fixture value", format: "month" } },
    };
    const shown = showField(fieldOf(entity, "period", { period: "2026-03" }));
    expect(shown.inputOf("month").value).toBe("2026-03");
    shown.inputOf("month").onChange("2026-04");
    expect(shown.changes).toEqual(["2026-04"]);
  });
});

describe("RenderField derives an icon from the field name", () => {
  test("a field named email gets the mail icon, a declared icon wins", () => {
    expect(inputFor({ field: "email" })).toMatchObject({ kind: "text", icon: "mail" });
    expect(inputFor({ field: "email", icon: "lock" })).toMatchObject({
      kind: "text",
      icon: "lock",
    });
  });

  test("no icon for names it does not know", () => {
    expect(showField(viewField({ field: "foo" })).inputOf("text").icon).toBeUndefined();
    const quantity = viewField({ field: "quantity", type: "number", value: 1 });
    expect(showField(quantity).inputOf("number").icon).toBeUndefined();
  });

  test("a checkbox and a textarea have no icon slot", () => {
    const checkbox = showField(viewField({ field: "isActive", type: "boolean", value: false }));
    expect("icon" in checkbox.inputOf("boolean")).toBe(false);
    const textarea = showField(viewField({ field: "email", multiline: true }));
    expect("icon" in textarea.inputOf("textarea")).toBe(false);
  });
});

describe("the select display request travels from the entity to the input", () => {
  const options = ["jobs", "mail", "search", "events", "tenants"];
  const areaField = (display?: "radio" | "dropdown") =>
    fieldOf({ name: "ticket", fields: { area: { type: "select", options, display } } }, "area", {
      area: "jobs",
    });

  test.each(["radio", "dropdown", undefined] as const)("display: %s", (display) => {
    const field = areaField(display);
    expect(field.display).toBe(display);
    expect(showField(field).inputOf("select").display).toBe(display);
  });

  test("a multiSelect keeps its own checkboxes display", () => {
    const tags = { type: "multiSelect", options, display: "checkboxes" } as const;
    const field = fieldOf({ name: "ticket", fields: { tags } }, "tags", { tags: [] });
    expect(field.display).toBe("checkboxes");
  });
});

// Decoration of the editable input only: the value is never converted.
describe("unit suffix of an editable number", () => {
  type Unit = string | { readonly field: string };
  const sibling = { field: "mileageUnit" };

  const vehicle = (unit?: Unit): EntityDefinition => ({
    name: "vehicle",
    fields: {
      mileage: { type: "number", ...(unit !== undefined && { unit }) },
      mileageUnit: { type: "text", allowPlaintext: "test fixture value" },
    },
  });

  /** The entity as the browser gets it: projected into the app schema and shipped as JSON. */
  function shippedVehicle(unit: Unit): EntityDefinition {
    const feature = defineFeature("fleet", (r) => {
      r.entity(vehicle(unit));
    });
    const app = buildAppSchema(createRegistry([feature]));
    return JSON.parse(JSON.stringify(app.features[0]?.entities["vehicle"]));
  }

  const showMileage = (entity: EntityDefinition, mileageUnit?: string) => {
    const row = { mileage: 58, ...(mileageUnit !== undefined && { mileageUnit }) };
    return showField(fieldOf(entity, "mileage", row), { row });
  };

  test.each<[string, EntityDefinition, string | undefined, string | undefined]>([
    ["a static unit", vehicle("km"), undefined, "km"],
    ["no unit configured", vehicle(), undefined, undefined],
    ["a static unit in the shipped schema", shippedVehicle("mi"), undefined, "mi"],
    ["a sibling unit in the shipped schema", shippedVehicle(sibling), "km", "km"],
    ["a missing sibling value: no guessed default", vehicle(sibling), undefined, undefined],
    ["an empty sibling value: no guessed default", vehicle(sibling), "", undefined],
    [
      "an overlong sibling text: no suffix instead of overflowing the number",
      vehicle(sibling),
      "Kilometer pro Stunde laut Herstellerangabe",
      undefined,
    ],
  ])("%s", (_name, entity, mileageUnit, unit) => {
    const input = showMileage(entity, mileageUnit).inputOf("number");
    expect(input.unit).toBe(unit);
    expect(input.value).toBe(58);
  });

  test("a sibling unit follows the live row", () => {
    const shown = showMileage(vehicle(sibling), "mi");
    expect(shown.inputOf("number").unit).toBe("mi");
    const row = { mileage: 58, mileageUnit: "km" };
    shown.update(fieldOf(vehicle(sibling), "mileage", row), { row });
    expect(shown.inputOf("number").unit).toBe("km");
  });
});
