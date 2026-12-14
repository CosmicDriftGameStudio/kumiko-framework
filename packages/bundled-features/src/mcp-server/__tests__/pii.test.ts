import { describe, expect, test } from "bun:test";
import {
  createDerivedField,
  createEntity,
  createReferenceField,
  createTextField,
  type EntityDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { collectPiiFieldNames, stripPii } from "../pii.ts";

describe("stripPii", () => {
  const names = new Set(["email"]);

  test("dates and Temporal values survive as ISO strings, also nested, while pii keys are cut", () => {
    const instant = Temporal.Instant.from("2026-12-01T10:00:00Z");
    const result = stripPii(
      {
        rows: [
          {
            email: "a@b.test",
            date: new Date("2026-11-30T00:00:00Z"),
            insertedAt: instant,
            nested: { changedAt: new Date("2026-12-02T08:30:00Z"), email: "x" },
          },
        ],
      },
      names,
    );
    expect(JSON.parse(JSON.stringify(result))).toEqual({
      rows: [
        {
          date: "2026-11-30T00:00:00.000Z",
          insertedAt: instant.toJSON(),
          nested: { changedAt: "2026-12-02T08:30:00.000Z" },
        },
      ],
    });
  });

  test("a class instance is still stripped: its pii field never passes", () => {
    class Row {
      readonly email = "a@b.test";
      readonly label = "visible";
    }
    expect(JSON.parse(JSON.stringify(stripPii({ rows: [new Row()] }, names)))).toEqual({
      rows: [{ label: "visible" }],
    });
  });
});

describe("collectPiiFieldNames and derived fields", () => {
  const person = createEntity({
    name: "person",
    fields: {
      firstName: createTextField({ personal: "self", find: "none" }),
      city: createTextField({ personal: false, reason: "technical_reference" }),
    },
    derivedFields: {
      fullName: createDerivedField({
        valueType: "text",
        derive: (row) => String(row["firstName"]),
      }),
      shownName: createDerivedField({
        valueType: "text",
        sql: { kind: "coalesce", fields: ["firstName", "city"] },
      }),
      shownCity: createDerivedField({
        valueType: "text",
        sql: { kind: "coalesce", fields: ["city"] },
      }),
    },
  });
  const ticket = createEntity({
    name: "ticket",
    fields: {
      title: createTextField({ personal: false, reason: "technical_reference" }),
      person: createReferenceField({
        entity: "p:person",
        labelField: "firstName",
        personal: false,
        reason: "technical_reference",
      }),
    },
    derivedFields: {
      personName: createDerivedField({
        valueType: "text",
        sql: {
          kind: "related",
          entity: "p:person",
          on: { field: "id", outer: "person" },
          measure: { kind: "first", field: "firstName", orderBy: "id", direction: "asc" },
        },
      }),
      personCity: createDerivedField({
        valueType: "text",
        sql: {
          kind: "related",
          entity: "p:person",
          on: { field: "id", outer: "person" },
          measure: { kind: "first", field: "city", orderBy: "id", direction: "asc" },
        },
      }),
      personCount: createDerivedField({
        valueType: "number",
        sql: {
          kind: "related",
          entity: "p:person",
          on: { field: "id", outer: "person" },
          measure: { kind: "count" },
        },
      }),
    },
  });
  const names = collectPiiFieldNames(
    new Map<string, EntityDefinition>([
      ["p:person", person],
      ["p:ticket", ticket],
    ]),
  );

  test("a derived field that reads personal data is personal, one that does not stays", () => {
    expect(names.has("fullName")).toBe(true);
    expect(names.has("shownName")).toBe(true);
    expect(names.has("shownCity")).toBe(false);
    expect(names.has("personName")).toBe(true);
    expect(names.has("personCity")).toBe(false);
    expect(names.has("personCount")).toBe(false);
  });

  test("a JS derive of an entity without personal fields is not touched", () => {
    expect(names.has("title")).toBe(false);
  });
});
