import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { getZodStringLiterals } from "../zod-shape.ts";

const SORTS = ["number", "urgency"] as const;

describe("getZodStringLiterals", () => {
  test("reads a plain enum", () => {
    expect(getZodStringLiterals(z.enum(SORTS))).toEqual(["number", "urgency"]);
  });

  test.each([
    ["optional", z.enum(SORTS).optional()],
    ["default", z.enum(SORTS).default("number")],
    ["catch", z.enum(SORTS).catch("number")],
    ["optional then catch", z.enum(SORTS).optional().catch(undefined)],
  ])("sees through %s", (_name, schema) => {
    expect(getZodStringLiterals(schema)).toEqual(["number", "urgency"]);
  });

  test("a plain string cannot be enumerated", () => {
    expect(getZodStringLiterals(z.string().optional().catch(undefined))).toBeUndefined();
  });
});
