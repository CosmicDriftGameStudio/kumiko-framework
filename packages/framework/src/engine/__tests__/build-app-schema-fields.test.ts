import { describe, expect, test } from "bun:test";
import { createTenantConfig } from "../config-helpers.ts";
import type { MultiSelectFieldDef } from "../types/fields.ts";
import { looseEntity } from "./_schema-fixtures.ts";
import { schemaOf } from "./boot-fixtures.ts";

type Field = Readonly<Record<string, unknown>>;

const projectEntity = (fields: Readonly<Record<string, Field>>, rest?: object) =>
  schemaOf("ent", (r) => r.entity(looseEntity("thing", fields, rest))).feature.entities["thing"];
const projectField = (field: Field) => projectEntity({ value: field })?.fields["value"];

describe("buildAppSchema — what the client gets of a field", () => {
  const isBroken = { field: "result", eq: "not_ok" };
  const select = { type: "select", options: ["open", "closed"] };
  const checklist = {
    type: "embedded",
    multiple: true,
    schema: {
      measured: { type: "number", required: true },
      amount: { type: "money" },
      price: { type: "decimal", scale: 2 },
      result: { ...select, optionTones: { closed: "bad" } },
      finding: { type: "text", visibleWhen: isBroken, requiredWhen: isBroken },
      photos: {
        type: "images",
        capture: "environment",
        maxCount: 5,
        maxSize: "5mb",
        accept: ["jpg"],
        visibleWhen: isBroken,
      },
    },
    minItems: 1,
    maxItems: 20,
    derived: {
      amount: { op: "multiply", from: ["qty", "unitPrice"] },
      result: {
        op: "inRange",
        from: ["measured", "min", "max"],
        inside: "ok",
        outside: "not_ok",
        when: { field: "kind", eq: "measurement" },
      },
    },
    totals: ["amount"],
    totalsMatch: { amount: "invoiceTotal" },
  };
  const instants = { min: "2020-01-01T00:00:00Z", max: "2030-01-01T00:00:00Z", locale: "de-DE" };
  const shared = { a: 1 };

  // Strict: a property the field does not set must not appear either.
  test.each<[Field]>([
    [{ type: "text" }],
    [{ type: "text", default: "", searchable: true, filterable: true }],
    [{ type: "text", default: { rows: [1, "x"], flag: true } }],
    [{ type: "text", default: { x: shared, y: shared } }],
    [{ type: "text", multiline: { rows: 6 } }],
    [{ type: "text", multiline: true }],
    [{ type: "longText", multiline: true }],
    [{ type: "text", format: "password" }],
    // The renderer picks the masked input from writeOnly.
    [{ type: "text", sensitive: true, writeOnly: true }],
    [{ type: "text", visibleWhen: isBroken, requiredWhen: isBroken }],
    [{ type: "boolean", default: false }],
    [{ type: "number", default: 0, min: 0, max: 100 }],
    [{ type: "number", grouping: false }],
    [{ type: "number", unit: "mi" }],
    [{ type: "number", unit: { field: "mileageUnit" } }],
    [{ type: "money" }],
    [{ type: "money", currency: { kind: "tenant" } }],
    [{ type: "money", currency: { kind: "literal", code: "USD" } }],
    [{ type: "date", min: "1900-01-01", max: "2026-08-28", locale: "de-DE" }],
    [{ type: "timestamp", ...instants, locatedBy: "pickupTz" }],
    [{ type: "locatedTimestamp", ...instants }],
    [select],
    [{ ...select, filterable: true, display: "radio" }],
    [{ ...select, optionTones: { closed: "bad" }, optionIcons: { closed: "dashboard" } }],
    [{ ...select, optionsAvailabilityQuery: "shop:query:plan-availability" }],
    [{ ...select, conditionalOptions: [{ options: ["closed"], when: isBroken }] }],
    [{ type: "multiSelect", options: ["x", "y"] }],
    [{ type: "multiSelect", options: ["a"], display: "checkboxes", columns: 3, maxRows: 5 }],
    // Without entity/labelField the options query hits `<feature>:query::list` (404).
    [{ type: "reference", entity: "tag", labelField: "label", multiple: true }],
    [{ type: "reference", entity: "leases:entity:lease", optionsQuery: "d:query:lease:options" }],
    [{ type: "file", accept: ["application/pdf"], maxSize: "5mb" }],
    [{ type: "image", variants: { thumb: { fit: "cover", size: { width: 120, height: 120 } } } }],
    [{ type: "image", capture: "environment", accept: ["image/*"], maxSize: "10mb" }],
    [{ type: "images", capture: "user" }],
    [checklist],
  ])("all of %j", (field) => {
    expect(JSON.parse(JSON.stringify(projectField(field)))).toStrictEqual(field);
  });

  const lines = { type: "embedded", multiple: true, schema: { qty: { type: "number" } } };

  test.each<[string, Field, Field]>([
    ["a function default", { type: "text", default: () => "id" }, { type: "text" }],
    ["a class instance default", { type: "text", default: new Date() }, { type: "text" }],
    ["a NaN default", { type: "number", default: Number.NaN }, { type: "number" }],
    [
      "an infinite default",
      { type: "number", default: Number.POSITIVE_INFINITY },
      { type: "number" },
    ],
    [
      "a function as unit field",
      { type: "number", unit: { field: () => "km" } },
      { type: "number" },
    ],
    ["a function as row count", { type: "text", multiline: { rows: () => 4 } }, { type: "text" }],
    [
      "functions one level deep in the embedded properties",
      {
        ...lines,
        derived: { amount: { op: "multiply", from: () => ["qty"] } },
        totals: [() => "amount"],
        totalsMatch: { amount: () => "invoiceTotal" },
      },
      lines,
    ],
    [
      "only the function of a sub-field, not the whole schema map",
      { ...lines, schema: { qty: { type: "number", required: true, default: () => 1 } } },
      { ...lines, schema: { qty: { type: "number", required: true } } },
    ],
  ])("without %s", (_name, field, projected) => {
    expect(projectField(field)).toStrictEqual(projected as never);
  });

  test("every key of a MultiSelectFieldDef is either forwarded or deliberately not", () => {
    // Typecheck guard: a new key missing from these lists stops `_allKeysClassified` from compiling.
    const FORWARDED = {
      type: "multiSelect",
      required: true,
      filterable: true,
      options: ["a", "b"],
      display: "checkboxes",
      columns: 2,
      maxRows: 4,
      optionsAvailabilityQuery: "ent:query:tag-availability",
      default: ["a"],
      // Write-response redaction server-side AND the renderer's prefill block.
      sensitive: true,
      visibleWhen: { field: "kind", eq: "a" },
      requiredWhen: { field: "kind", eq: "a" },
    };
    const SERVER_ONLY = {
      access: { read: ["admin"] },
      pii: true,
      userOwned: { ownerField: "authorId" },
      tenantOwned: true,
      recordOwned: true,
      anonymize: () => "[ANONYMIZED]",
      allowPlaintext: "is_business_data",
      lookupable: true,
      subjectRef: true,
      description: "tags for the thing",
    };
    // actionForm and configEdit fields only; entity fields reject them at boot.
    type FormOnly = "optionsQuery" | "optionsQueryPayload";
    type Classified = keyof typeof FORWARDED | keyof typeof SERVER_ONLY | FormOnly;
    const _allKeysClassified: Exclude<keyof MultiSelectFieldDef, Classified> extends never
      ? true
      : never = true;

    expect(projectField({ ...FORWARDED, ...SERVER_ONLY })).toStrictEqual(FORWARDED as never);
  });

  test.each([0, -3, 2.5])("multiline.rows %p fails the build with the field name", (rows) => {
    expect(() => projectEntity({ notes: { type: "text", multiline: { rows } } })).toThrow(
      /"thing" field "notes": multiline\.rows must be a positive integer/,
    );
  });

  test("multiline.rows 0 on a configEdit screen field fails the build", () => {
    const build = () =>
      schemaOf("cfg", (r) => {
        r.config({ keys: { note: createTenantConfig("text", { default: "" }) } });
        r.screen({
          id: "settings",
          type: "configEdit",
          scope: "tenant",
          configKeys: { note: "cfg:config:note" },
          fields: { note: { type: "text", multiline: { rows: 0 } } } as never,
          layout: { sections: [{ title: "Basics", fields: ["note"] }] } as never,
        });
      });
    expect(build).toThrow(
      /"cfg:settings" field "note": multiline\.rows must be a positive integer/,
    );
  });
});

describe("buildAppSchema — what the client gets of an entity", () => {
  const fields = { label: { type: "text" } };

  // lockedWhen: the client shows locked records read-only.
  test.each<[object]>([
    [{}],
    [{ defaultCurrency: "USD" }],
    [{ lockedWhen: { field: "status", eq: "closed" } }],
  ])("%j next to name and fields", (rest) => {
    const projected = projectEntity(fields, rest);
    expect(JSON.parse(JSON.stringify(projected))).toStrictEqual({ name: "thing", fields, ...rest });
  });

  // Without them computeListViewModel throws "references unknown field".
  test("derived fields by value type, without the derive function", () => {
    const derivedFields = {
      phase: { valueType: "text", derive: () => "saving" },
      balance: { valueType: "decimal", derive: () => 0 },
    };
    expect(projectEntity(fields, { derivedFields })?.derivedFields).toStrictEqual({
      phase: { valueType: "text" },
      balance: { valueType: "decimal" },
    } as never);
  });

  test("no named filters, their filter functions stay on the server", () => {
    const namedFilters = { open: { filters: () => [{ field: "label", op: "eq", value: "open" }] } };
    expect(projectEntity(fields, { namedFilters })).toStrictEqual({
      name: "thing",
      fields,
    } as never);
  });
});
