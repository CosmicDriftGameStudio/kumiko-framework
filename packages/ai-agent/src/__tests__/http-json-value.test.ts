import { describe, expect, test } from "bun:test";
import { asHttpJsonValue } from "../http-json-value.ts";

describe("asHttpJsonValue", () => {
  test("a bigint inside the safe integer range becomes a number, at any depth", () => {
    expect(
      asHttpJsonValue({ price: 1_250_000n, refs: { car: { price: -42n } }, list: [7n] }),
    ).toEqual({ price: 1_250_000, refs: { car: { price: -42 } }, list: [7] });
  });

  test("a bigint beyond the safe integer range keeps every digit as a decimal string", () => {
    expect(asHttpJsonValue({ high: 9_007_199_254_740_993n, low: -9_007_199_254_740_993n })).toEqual(
      { high: "9007199254740993", low: "-9007199254740993" },
    );
  });

  test("the largest safe integer stays a number", () => {
    expect(asHttpJsonValue(BigInt(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
  });

  test("a timestamp takes its JSON form and an absent result stays absent", () => {
    expect(asHttpJsonValue({ at: Temporal.Instant.from("2026-11-19T22:50:55Z") })).toEqual({
      at: "2026-11-19T22:50:55Z",
    });
    expect(asHttpJsonValue(undefined)).toBeUndefined();
  });
});
