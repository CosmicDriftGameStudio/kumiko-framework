import { describe, expect, test } from "bun:test";
import { missingRequiredFields } from "../missing-required.ts";

const SCHEMA = { type: "object", required: ["lastName", "email", "age"] };

describe("missingRequiredFields", () => {
  test("reports missing keys, null and blank strings, not present values", () => {
    expect(missingRequiredFields(SCHEMA, { email: null, age: "  ", lastName: "Meier" })).toEqual([
      "email",
      "age",
    ]);
    expect(missingRequiredFields(SCHEMA, { email: "", age: 0 })).toEqual(["lastName", "email"]);
  });

  test("nothing missing when all are present, or the schema has no required list", () => {
    expect(missingRequiredFields(SCHEMA, { lastName: "M", email: "a@b.c", age: 0 })).toEqual([]);
    expect(missingRequiredFields({ type: "object" }, {})).toEqual([]);
    expect(missingRequiredFields(undefined, {})).toEqual([]);
  });
});
