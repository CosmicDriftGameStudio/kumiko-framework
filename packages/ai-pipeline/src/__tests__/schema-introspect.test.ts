import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { describeParamsSchema } from "../schema-introspect.ts";

describe("describeParamsSchema", () => {
  test("maps string/number/boolean/enum fields with required + defaults", () => {
    const schema = z.object({
      systemNote: z.string().optional(),
      temperature: z.number().min(0).max(2).default(0.7),
      strict: z.boolean().default(false),
      style: z.enum(["formal", "casual"]),
    });
    expect(describeParamsSchema(schema)).toEqual([
      { name: "systemNote", kind: "string", required: false },
      { name: "temperature", kind: "number", required: false, defaultValue: 0.7, min: 0, max: 2 },
      { name: "strict", kind: "boolean", required: false, defaultValue: false },
      { name: "style", kind: "enum", required: true, options: ["formal", "casual"] },
    ]);
  });

  test("plain z.number().int() carries no min/max noise from the safe-integer bounds", () => {
    const schema = z.object({ retries: z.number().int() });
    expect(describeParamsSchema(schema)).toEqual([
      { name: "retries", kind: "number", required: true },
    ]);
  });

  test("unsupported nested shapes fall back to kind: json instead of dropping the field", () => {
    const schema = z.object({
      allowList: z.array(z.string()),
      meta: z.object({ a: z.string() }),
    });
    expect(describeParamsSchema(schema)).toEqual([
      { name: "allowList", kind: "json", required: true },
      { name: "meta", kind: "json", required: true },
    ]);
  });

  test("a schema without a fixed property set returns null (whole-object JSON fallback)", () => {
    expect(describeParamsSchema(z.record(z.string(), z.unknown()))).toBeNull();
  });

  test("a type JSON Schema cannot express falls back to json instead of throwing", () => {
    const schema = z.object({ since: z.date(), limit: z.string().transform(Number) });
    expect(describeParamsSchema(schema)).toEqual([
      { name: "since", kind: "json", required: true },
      { name: "limit", kind: "string", required: true },
    ]);
  });

  test("required is required-array-driven, not presence of a default", () => {
    const schema = z.object({ withDefault: z.string().default("x"), noDefault: z.string() });
    const fields = describeParamsSchema(schema);
    expect(fields?.find((f) => f.name === "withDefault")?.required).toBe(false);
    expect(fields?.find((f) => f.name === "noDefault")?.required).toBe(true);
  });
});
