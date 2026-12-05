import { describe, expect, test } from "bun:test";
import { TZ_OPTIONS } from "../tz-options.ts";

describe("TZ_OPTIONS", () => {
  test("offers Berlin with value equal to label", () => {
    expect(TZ_OPTIONS.find((o) => o.value === "Europe/Berlin")).toEqual({
      value: "Europe/Berlin",
      label: "Europe/Berlin",
    });
  });

  test("has no duplicate zones", () => {
    const values = TZ_OPTIONS.map((o) => o.value);
    expect(new Set(values).size).toBe(values.length);
  });
});
