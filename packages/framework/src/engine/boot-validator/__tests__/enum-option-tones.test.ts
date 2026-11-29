import { describe, expect, test } from "bun:test";
import {
  validateBooleanTones,
  validateEnumOptionTones,
  validateFormatSpecOptions,
} from "../screens-lists.ts";

describe("validateEnumOptionTones", () => {
  test("accepts known tones", () => {
    expect(() =>
      validateEnumOptionTones("p", {
        field: "status",
        renderer: { format: "enumOption", keyPrefix: "s.", tones: { ok: "ok", failed: "bad" } },
      }),
    ).not.toThrow();
  });

  test("rejects a typo'd tone", () => {
    expect(() =>
      validateEnumOptionTones("p", {
        field: "status",
        renderer: { format: "enumOption", keyPrefix: "s.", tones: { failed: "danger" } },
      }),
    ).toThrow(/column "status" has enumOption tones danger/);
  });
});

describe("validateBooleanTones", () => {
  const column = (renderer: object) => ({ field: "parked", renderer });

  test("accepts a tone with its label", () => {
    expect(() =>
      validateBooleanTones(
        "p",
        column({ format: "boolean", trueLabel: "Parked", trueTone: "warn", falseLabel: "Active" }),
      ),
    ).not.toThrow();
  });

  test("rejects a tone without its label", () => {
    expect(() =>
      validateBooleanTones("p", column({ format: "boolean", falseTone: "ok", trueLabel: "Yes" })),
    ).toThrow(/sets falseTone without falseLabel/);
  });

  test("rejects an unknown tone", () => {
    expect(() =>
      validateBooleanTones(
        "p",
        column({ format: "boolean", trueLabel: "Yes", trueTone: "danger" }),
      ),
    ).toThrow(/trueTone danger/);
  });
});

describe("validateFormatSpecOptions", () => {
  const column = (renderer: object) => ({ field: "total", renderer });

  test("accepts known amountIn values and a valid digit range", () => {
    expect(() =>
      validateFormatSpecOptions(
        "p",
        column({ format: "currency", currency: "BRL", amountIn: "major" }),
      ),
    ).not.toThrow();
    expect(() =>
      validateFormatSpecOptions(
        "p",
        column({ format: "unit", unit: "kg", minimumFractionDigits: 1, maximumFractionDigits: 3 }),
      ),
    ).not.toThrow();
  });

  test("rejects a typo'd amountIn", () => {
    expect(() =>
      validateFormatSpecOptions(
        "p",
        column({ format: "currency", currency: "BRL", amountIn: "Major" }),
      ),
    ).toThrow(/amountIn Major/);
  });

  test("rejects out-of-range and inverted fraction digits", () => {
    expect(() =>
      validateFormatSpecOptions(
        "p",
        column({ format: "unit", unit: "kg", maximumFractionDigits: 21 }),
      ),
    ).toThrow(/maximumFractionDigits 21/);
    expect(() =>
      validateFormatSpecOptions(
        "p",
        column({ format: "unit", unit: "kg", minimumFractionDigits: 3, maximumFractionDigits: 1 }),
      ),
    ).toThrow(/minimumFractionDigits 3 above maximumFractionDigits 1/);
  });
});
