import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { examplePayload, fieldRows, typeLabel } from "../schema-fields.ts";

function labelOf(schema: z.ZodType): string {
  return typeLabel(z.toJSONSchema(schema, { io: "input" }));
}

describe("typeLabel", () => {
  test("a nullable string is labelled with its type and null", () => {
    expect(labelOf(z.string().nullable().optional())).toBe("string | null");
  });

  test("a nullable string keeps its format", () => {
    expect(labelOf(z.string().email().nullable())).toBe("string (email) | null");
  });

  test("a plain number stays a number", () => {
    expect(labelOf(z.number())).toBe("number");
  });

  test("null is named once when nullable wrappers nest", () => {
    expect(labelOf(z.string().uuid().nullable().nullable())).toBe("string (uuid) | null");
  });
});

test("a list of objects is followed by the fields of one entry", () => {
  const schema = z.object({
    states: z.array(z.object({ id: z.uuid(), state: z.enum(["up", "down"]).optional() })),
    tags: z.array(z.string()),
  });
  expect(
    fieldRows(z.toJSONSchema(schema, { io: "input" })).map(({ name, type, required }) => [
      name,
      type,
      required,
    ]),
  ).toEqual([
    ["states", "array of object", true],
    ["states[].id", "string (uuid)", true],
    ["states[].state", '"up" | "down"', false],
    ["tags", "array of string", true],
  ]);
});

describe("fields a handler excludes", () => {
  const schema = z.object({
    id: z.string(),
    changes: z.object({ title: z.string(), status: z.never().optional() }),
  });
  const json = z.toJSONSchema(schema, { io: "input" });

  test("they have no row in the field table", () => {
    expect(fieldRows(json).map((row) => row.name)).toEqual(["id", "changes", "changes.title"]);
  });

  test("the example leaves them out and satisfies the schema", () => {
    const example = examplePayload(json);
    expect(example).toEqual({ id: "text", changes: { title: "text" } });
    expect(schema.safeParse(example).success).toBe(true);
  });
});
