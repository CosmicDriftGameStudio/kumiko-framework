import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createEntity, createLocatedTimestampField, createMoneyField } from "../../engine/index.ts";
import { flattenCompoundTypes, rehydrateCompoundTypes } from "../compound-types.ts";
import { flattenLocatedTimestamp, rehydrateLocatedTimestamp } from "../located-timestamp.ts";
import { flattenMoney, rehydrateMoney } from "../money.ts";
import { plainText } from "./unit-stage.ts";

const order = createEntity({
  name: "order",
  defaultCurrency: "EUR",
  fields: {
    label: plainText,
    pickup: createLocatedTimestampField(),
    delivery: createLocatedTimestampField(),
    buyingPrice: createMoneyField(),
    sellingPrice: createMoneyField(),
  },
});

type Row = Record<string, unknown>;

// 10:00 in Lisbon in April (UTC+1), as the API and as the columns carry it.
const lisbon = { at: "2026-04-15T10:00:00", tz: "Europe/Lisbon" };
const lisbonRead = { ...lisbon, utc: "2026-04-15T09:00:00Z" };
const lisbonColumns = { pickupUtc: "2026-04-15T09:00:00Z", pickupTz: "Europe/Lisbon" };
const tokyo = { at: "2026-04-16T18:00:00", tz: "Asia/Tokyo" };
const tokyoRead = { ...tokyo, utc: "2026-04-16T09:00:00Z" };
const tokyoColumns = { deliveryUtc: "2026-04-16T09:00:00Z", deliveryTz: "Asia/Tokyo" };

const euro = { amount: 45_000, currency: "EUR" };
const euroColumns = { buyingPrice: 45_000, buyingPriceCurrency: "EUR" };
const dollar = { amount: 60_000, currency: "USD" };
const dollarColumns = { sellingPrice: 60_000, sellingPriceCurrency: "USD" };

// Instants keep their value in internal slots, which toEqual does not compare.
const readable = (row: Row): Row => JSON.parse(JSON.stringify(row));

describe("located timestamp: write", () => {
  test.each<[string, Row, Row]>([
    ["local time becomes UTC plus zone", { pickup: lisbon }, lisbonColumns],
    ["utc is stored directly", { pickup: { utc: lisbonRead.utc, tz: lisbon.tz } }, lisbonColumns],
    [
      "utc wins over an inconsistent local time",
      { pickup: { ...lisbon, utc: "2026-04-15T07:00:00Z" } },
      { pickupUtc: "2026-04-15T07:00:00Z", pickupTz: "Europe/Lisbon" },
    ],
    [
      "two fields convert on their own",
      { pickup: lisbon, delivery: tokyo },
      { ...lisbonColumns, ...tokyoColumns },
    ],
    [
      "after the switch to summer time in Berlin",
      { pickup: { at: "2026-03-29T04:30:00", tz: "Europe/Berlin" } },
      { pickupUtc: "2026-03-29T02:30:00Z", pickupTz: "Europe/Berlin" },
    ],
    ["other fields stay", { label: "Acme", pickup: lisbon }, { label: "Acme", ...lisbonColumns }],
    ["a missing field is skipped", { label: "X" }, { label: "X" }],
  ])("%s", (_name, payload, columns) => {
    expect(readable(flattenLocatedTimestamp(payload, order))).toEqual(columns);
  });

  test("the UTC column receives an Instant", () => {
    const { pickupUtc } = flattenLocatedTimestamp({ pickup: lisbon }, order);
    expect(pickupUtc).toBeInstanceOf(Temporal.Instant);
  });
});

describe("located timestamp: read", () => {
  test.each<[string, Row, Row]>([
    ["columns become local time, zone and utc", lisbonColumns, { pickup: lisbonRead }],
    [
      "the Postgres text form with a space is normalized",
      { ...lisbonColumns, pickupUtc: "2026-04-15 09:00:00+00" },
      { pickup: lisbonRead },
    ],
    [
      "each field in its own zone",
      { ...lisbonColumns, ...tokyoColumns },
      { pickup: lisbonRead, delivery: tokyoRead },
    ],
    // In Tokyo it is already the next day; the stored zone decides, not the reader's.
    [
      "late evening keeps the day of the stored zone",
      { ...lisbonColumns, pickupUtc: "2026-04-15T22:30:00Z" },
      { pickup: { ...lisbon, at: "2026-04-15T23:30:00", utc: "2026-04-15T22:30:00Z" } },
    ],
    ["a missing field is skipped", { label: "X" }, { label: "X" }],
  ])("%s", (_name, columns, payload) => {
    expect(rehydrateLocatedTimestamp(columns, order)).toEqual(payload);
  });

  test("a zone without its UTC value is corrupt data and yields no field", () => {
    const read = rehydrateLocatedTimestamp({ pickupTz: "Europe/Lisbon" }, order);
    expect(read["pickup"]).toBeUndefined();
  });

  test("works without a global Temporal", () => {
    const savedGlobal = (globalThis as { Temporal?: unknown }).Temporal;
    delete (globalThis as { Temporal?: unknown }).Temporal;
    try {
      expect(rehydrateLocatedTimestamp(lisbonColumns, order)).toEqual({ pickup: lisbonRead });
    } finally {
      if (savedGlobal === undefined) delete (globalThis as { Temporal?: unknown }).Temporal;
      else (globalThis as { Temporal?: unknown }).Temporal = savedGlobal;
    }
  });
});

// API, event and database carry the same integer amount in the currency's minor unit.
describe("money: write", () => {
  test.each<[string, Row, Row]>([
    ["amount and currency get a column each", { buyingPrice: euro }, euroColumns],
    [
      "two fields convert on their own",
      { buyingPrice: euro, sellingPrice: dollar },
      { ...euroColumns, ...dollarColumns },
    ],
    [
      "other fields stay",
      { label: "Premium", buyingPrice: euro },
      { label: "Premium", ...euroColumns },
    ],
  ])("%s", (_name, payload, columns) => {
    expect(flattenMoney(payload, order)).toEqual(columns);
  });

  test.each([
    ["the entity's default currency", "USD", { amount: 199 }, "USD"],
    ["EUR when the entity names none", undefined, { amount: 199 }, "EUR"],
    ["JPY, which has no decimals", "JPY", { amount: 199, currency: "JPY" }, "JPY"],
  ])("stores the amount as given in %s", (_name, defaultCurrency, fee, currency) => {
    const fields = { fee: createMoneyField() };
    const invoice = createEntity({ name: "invoice", defaultCurrency, fields });
    expect(flattenMoney({ fee }, invoice)).toEqual({ fee: 199, feeCurrency: currency });
  });

  test("an undefined or null field is passed on", () => {
    const flat = flattenMoney({ buyingPrice: undefined, sellingPrice: null }, order);
    expect(flat["buyingPrice"]).toBeUndefined();
    expect(flat["sellingPrice"]).toBeNull();
  });

  test("a non-integer amount throws", () => {
    expect(() => flattenMoney({ buyingPrice: { ...euro, amount: 12.5 } }, order)).toThrow(
      /amount must be an integer in minor units of EUR \(got 12\.5\)/,
    );
  });

  test.each([450, "100"])("a bare value %p throws", (buyingPrice) => {
    expect(() => flattenMoney({ buyingPrice }, order)).toThrow(
      /expected \{ amount, currency \} with amount in minor units/,
    );
  });
});

describe("money: read", () => {
  test.each<[string, Row, Row]>([
    ["the columns become one value", euroColumns, { buyingPrice: euro }],
    [
      "bigint arriving as a string becomes a number",
      { ...euroColumns, buyingPrice: "45000" },
      { buyingPrice: euro },
    ],
    [
      "a missing currency falls back to the entity's default",
      { buyingPrice: 45_000 },
      { buyingPrice: euro },
    ],
    [
      "two fields convert on their own",
      { ...euroColumns, ...dollarColumns },
      { buyingPrice: euro, sellingPrice: dollar },
    ],
  ])("%s", (_name, columns, payload) => {
    expect(rehydrateMoney(columns, order)).toStrictEqual(payload);
  });

  test("a null amount yields no field", () => {
    const read = rehydrateMoney({ ...euroColumns, buyingPrice: null }, order);
    expect(read["buyingPrice"]).toBeUndefined();
  });

  test.each([
    ["no number", "not-a-number"],
    ["a fraction", "45000.7"],
    ["beyond the safe integers", "9007199254740993"],
  ])("a stored amount that is %s throws instead of losing money", (_name, buyingPrice) => {
    expect(() => rehydrateMoney({ ...euroColumns, buyingPrice }, order)).toThrow(
      /not a safe integer — DB corruption/,
    );
  });

  test("a stored amount of an unexpected type throws", () => {
    expect(() => rehydrateMoney({ ...euroColumns, buyingPrice: true }, order)).toThrow(
      /unexpected type/,
    );
  });
});

describe("the pipeline over all compound types", () => {
  const payload = { label: "ACME", pickup: lisbon, buyingPrice: euro };
  const columns = { label: "ACME", ...lisbonColumns, ...euroColumns };

  test("writes every compound field into its columns", () => {
    expect(readable(flattenCompoundTypes(payload, order))).toEqual(columns);
  });

  test("reads every compound field back", () => {
    expect(rehydrateCompoundTypes(columns, order)).toEqual({ ...payload, pickup: lisbonRead });
  });

  test("a payload without compound fields stays as it is", () => {
    expect(flattenCompoundTypes({ label: "ACME" }, order)).toEqual({ label: "ACME" });
    expect(flattenCompoundTypes({}, order)).toEqual({});
    expect(rehydrateCompoundTypes({ label: "ACME" }, order)).toEqual({ label: "ACME" });
  });

  test("what was written reads back equal, plus the UTC value", () => {
    const original = { ...payload, sellingPrice: { amount: 5_679_916, currency: "USD" } };
    const read = rehydrateCompoundTypes(flattenCompoundTypes(original, order), order);
    expect(read).toEqual({ ...original, pickup: lisbonRead });
  });

  test.each([
    ["flattenLocatedTimestamp", flattenLocatedTimestamp, payload],
    ["flattenMoney", flattenMoney, payload],
    ["flattenCompoundTypes", flattenCompoundTypes, payload],
    ["rehydrateMoney", rehydrateMoney, columns],
    ["rehydrateCompoundTypes", rehydrateCompoundTypes, columns],
  ])("%s does not change its input", (_name, convert, input) => {
    const before = structuredClone(input);
    convert(input, order);
    expect(input).toStrictEqual(before);
  });
});
