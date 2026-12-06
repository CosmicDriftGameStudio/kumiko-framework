import { describe, expect, test } from "bun:test";
import { formatLocaleNumber, parseLocaleNumber, separatorsFromSample } from "../locale-number.ts";

describe("locale-number", () => {
  test("formats with the locale's grouping and decimal separators", () => {
    expect(formatLocaleNumber(1234.5, "de-DE", { grouping: true })).toBe("1.234,5");
    expect(formatLocaleNumber(1234.5, "en-US", { grouping: true })).toBe("1,234.5");
  });

  test("grouping off drops the thousands separator", () => {
    expect(formatLocaleNumber(1234.5, "de-DE", { grouping: false })).toBe("1234,5");
  });

  test("never rounds a stored value (20 fraction digits)", () => {
    expect(formatLocaleNumber(0.1234567, "en-US", { grouping: false })).toBe("0.1234567");
  });

  test("a locale that groups only from five digits on still reads its own grouped output", () => {
    expect(
      parseLocaleNumber(formatLocaleNumber(12345.5, "es-ES", { grouping: true }), "es-ES"),
    ).toBe(12345.5);
    expect(parseLocaleNumber("1234,5", "es-ES")).toBe(1234.5);
  });

  test("parses grouped and decimal input of the locale", () => {
    expect(parseLocaleNumber("1.234,5", "de-DE")).toBe(1234.5);
    expect(parseLocaleNumber("-1,5", "de-DE")).toBe(-1.5);
  });

  test("rejects a minus that is not leading and non-numeric input", () => {
    expect(Number.isNaN(parseLocaleNumber("1-23", "de-DE"))).toBe(true);
    expect(Number.isNaN(parseLocaleNumber("12a", "de-DE"))).toBe(true);
  });
});

describe("separatorsFromSample", () => {
  test.each([
    ["1.234,5", { groupSep: ".", decimalSep: "," }],
    ["1,234.5", { groupSep: ",", decimalSep: "." }],
    ["1.234.567,5", { groupSep: ".", decimalSep: "," }],
    ["1234,5", { groupSep: ".", decimalSep: "," }],
    ["1 234,5", { groupSep: " ", decimalSep: "," }],
  ])("reads %j", (sample, expected) => {
    expect(separatorsFromSample(sample)).toEqual(expected);
  });
});
