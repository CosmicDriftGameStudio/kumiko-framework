import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { coerceRow } from "../../query.ts";
import { probeInfo } from "../unit-stage.ts";

const timestamptz = probeInfo({ at: "timestamptz" });
const date = probeInfo({ day: "date" });

describe("coerceRow: numbers", () => {
  const asNumber = probeInfo({ n: "bigint" }, "number");

  test.each([
    ["a non-numeric string stays", "abc", "abc"],
    ["a safe bigint becomes a number", 42n, 42],
    ["an unsafe value stays a bigint", "9007199254740993", 9007199254740993n],
  ])("bigint column read as number: %s", (_name, raw, read) => {
    expect(coerceRow({ n: raw }, asNumber)["n"]).toStrictEqual(read);
  });

  test("a bigint column without a JS mode keeps the bigint", () => {
    expect(coerceRow({ n: 42n }, probeInfo({ n: "bigint" }))["n"]).toBe(42n);
  });

  test.each(["integer", "int4", "smallint", "int2"])(
    "%s: numeric string and bigint become number",
    (pgType) => {
      const info = probeInfo({ n: pgType });
      expect(coerceRow({ n: "5" }, info)["n"]).toBe(5);
      expect(coerceRow({ n: 5n }, info)["n"]).toBe(5);
      expect(coerceRow({ n: "x" }, info)["n"]).toBe("x");
    },
  );

  test("a row where nothing changes is returned as the same object", () => {
    const row = { name: "a", n: 5 };
    expect(coerceRow(row, probeInfo({ n: "integer" }))).toBe(row);
  });
});

describe("coerceRow: timestamptz", () => {
  test("unparsable string and non-string non-Date objects stay unchanged", () => {
    const object = { not: "a date" };
    expect(coerceRow({ at: "not a timestamp" }, timestamptz)["at"]).toBe("not a timestamp");
    expect(coerceRow({ at: object }, timestamptz)["at"]).toBe(object);
  });

  test("a number becomes the Instant of those epoch milliseconds", () => {
    const { at } = coerceRow({ at: 1_700_000_000_000 }, timestamptz);
    expect(at).toBeInstanceOf(Temporal.Instant);
    expect((at as Temporal.Instant).epochMilliseconds).toBe(1_700_000_000_000);
  });

  // A fresh process may not have the global installed; relying on it crashed every read.
  test("coerces without a global Temporal", () => {
    const savedGlobal = (globalThis as { Temporal?: unknown }).Temporal;
    delete (globalThis as { Temporal?: unknown }).Temporal;
    try {
      const { at } = coerceRow({ at: new Date("2026-04-18T10:00:00Z") }, timestamptz);
      expect(at).toBeInstanceOf(Temporal.Instant);
      expect(String(at)).toBe("2026-04-18T10:00:00Z");
    } finally {
      if (savedGlobal === undefined) delete (globalThis as { Temporal?: unknown }).Temporal;
      else (globalThis as { Temporal?: unknown }).Temporal = savedGlobal;
    }
  });

  // Apps validate against the global class; a second polyfill copy would fail their schemas.
  test.each([
    ["Date", new Date("2026-04-18T10:00:00Z")],
    ["ISO string", "2026-04-18T10:00:00Z"],
  ])("a driver %s becomes an Instant of the global Temporal", (_name, raw) => {
    const { at } = coerceRow({ at: raw }, timestamptz);
    expect(at).toBeInstanceOf(globalThis.Temporal.Instant);
    expect(z.instanceof(globalThis.Temporal.Instant).safeParse(at).success).toBe(true);
  });
});

describe("coerceRow: date", () => {
  test.each(["tomorrow", "2024-13-45", 5])("%p is no calendar day and stays", (raw) => {
    expect(coerceRow({ day: raw }, date)["day"]).toBe(raw);
  });
});
