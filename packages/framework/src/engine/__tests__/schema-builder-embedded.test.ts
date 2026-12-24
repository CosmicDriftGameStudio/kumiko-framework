import { describe, expect, test } from "bun:test";
import { createEmbeddedListField, createEntity, createMoneyField } from "../factories.ts";
import { buildInsertSchema, buildUpdateSchema } from "../schema-builder.ts";

type Cells = Parameters<typeof createEmbeddedListField>[0];
type ListOptions = NonNullable<Parameters<typeof createEmbeddedListField>[1]>;

function invoiceOf(cells: Cells, options: ListOptions) {
  return createEntity({
    name: "entity",
    table: "Test",
    fields: {
      total: createMoneyField({ required: options.totalsMatch !== undefined }),
      lines: createEmbeddedListField(cells, options),
    },
    defaultCurrency: "EUR",
  });
}

const eur = (amount: number) => ({ amount, currency: "EUR" });
const product = { amount: { op: "multiply", from: ["qty", "price"] } } as const;
const decimal = (scale: number) => ({ type: "decimal", scale, required: true }) as const;
const numberCell = { type: "number", required: true } as const;
const numberCells = { qty: numberCell, price: numberCell, amount: { type: "number" } } as const;
const moneyCells = (qtyScale: number) =>
  ({
    qty: decimal(qtyScale),
    price: { type: "money", required: true },
    amount: { type: "money" },
  }) as const;

// The same schema runs in the client form controller and in the server write handler.
describe("totalsMatch", () => {
  const totalsMatch = { amount: "total" };
  const invoice = invoiceOf({ amount: { type: "money", required: true } }, { totalsMatch });
  const lines = (...amounts: number[]) => amounts.map((amount) => ({ amount }));

  // a round total can hide a unit mix-up (3000 vs 30), a crooked amount does not
  test.each<[string, object, string[]]>([
    ["the line sum equals the total", { total: eur(3000), lines: lines(1000, 2000) }, []],
    ["a crooked total matches", { total: eur(123456), lines: lines(100000, 23456) }, []],
    ["the sum diverges", { total: eur(3000), lines: lines(1000, 1500) }, ["lines"]],
    ["the total is 100x too small", { total: eur(1), lines: lines(10000) }, ["lines"]],
    [
      "the total has a non-default currency, the minor units match",
      { total: { amount: 3000, currency: "USD" }, lines: lines(1000, 2000) },
      ["total"],
    ],
  ])("%s", (_name, input, rejectedPaths) => {
    const issues = buildInsertSchema(invoice).safeParse(input).error?.issues ?? [];
    expect(issues.map((issue) => issue.path.join("."))).toEqual(rejectedPaths);
  });

  test.each([
    ["the embedded list", { total: eur(3000) }],
    ["the sibling total", { lines: lines(1000, 1500) }],
  ])("update payload omitting %s is rejected (totalsMatch pair incomplete)", (_name, input) => {
    expect(buildUpdateSchema(invoice).safeParse(input).success).toBe(false);
  });

  test("validates against the rounded derived values, not the raw products", () => {
    const schema = buildInsertSchema(invoiceOf(moneyCells(1), { derived: product, totalsMatch }));
    // 2.5 * 923 = 2307.5 rounds to 2308, plus 350: the total is 2658, not the raw 2657.5
    const rows = [
      { qty: 2.5, price: 923 },
      { qty: 3.5, price: 100 },
    ];
    expect(schema.safeParse({ total: eur(2658), lines: rows }).success).toBe(true);
  });
});

// The server is the authority for derived cells: a client value is overwritten, not checked,
// and the result is rounded to the target's precision instead of rejecting the row.
describe("embedded-list derived cell recomputation", () => {
  type Row = Record<string, number>;

  test.each<[string, Cells, Row, Row]>([
    [
      "a matching client value stays",
      numberCells,
      { qty: 3, price: 10, amount: 30 },
      { amount: 30 },
    ],
    [
      "a diverging client value is overwritten",
      numberCells,
      { qty: 3, price: 10, amount: 99 },
      { amount: 30 },
    ],
    ["an omitted cell is filled in", numberCells, { qty: 3, price: 10 }, { amount: 30 }],
    ["a number target stays unrounded", numberCells, { qty: 1.5, price: 2.5 }, { amount: 3.75 }],
    // 12.34 * 187 = 2307.58 minor units
    [
      "a money target gets whole minor units",
      moneyCells(2),
      { qty: 12.34, price: 187 },
      { amount: 2308 },
    ],
    // 2.5 * -923 = -2307.5: Math.round alone would give -2307
    [
      "a negative half-step rounds away from zero",
      moneyCells(1),
      { qty: 2.5, price: -923 },
      { amount: -2308 },
    ],
    // 1.005 * 100 is 100.49999999999999 in float: naive Math.round would give 1.00
    [
      "a decimal target survives the float half-step trap",
      { qty: decimal(3), price: numberCell, amount: { type: "decimal", scale: 2 } },
      { qty: 1.005, price: 1 },
      { amount: 1.01 },
    ],
  ])("qty * price: %s", (_name, cells, row, amount) => {
    const schema = buildInsertSchema(invoiceOf(cells, { derived: product }));
    expect<unknown>(schema.safeParse({ lines: [row] }).data?.["lines"]).toStrictEqual([
      { ...row, ...amount },
    ]);
  });

  test.each<[string, Cells, ListOptions["derived"], Row, Row]>([
    [
      "a missing source leaves the cell unset rather than 0",
      { ...numberCells, price: { type: "number" } },
      product,
      { qty: 3, amount: 30 },
      { qty: 3 },
    ],
    [
      "without `derived` the client value is untouched",
      { qty: numberCell, amount: { type: "number" } },
      undefined,
      { qty: 3, amount: 999 },
      { qty: 3, amount: 999 },
    ],
    [
      "a sum of scale-3 sources is rounded to a scale-2 target, not rejected",
      { a: decimal(3), b: decimal(3), c: decimal(3), total: { type: "decimal", scale: 2 } },
      { total: { op: "sum", from: ["a", "b", "c"] } },
      { a: 0.111, b: 0.111, c: 0.111 },
      { a: 0.111, b: 0.111, c: 0.111, total: 0.33 },
    ],
    // 2400.58 - 93 = 2307.58
    [
      "a subtract on a money target gives whole minor units",
      { gross: decimal(2), refund: decimal(2), total: { type: "money" } },
      { total: { op: "subtract", from: ["gross", "refund"] } },
      { gross: 2400.58, refund: 93 },
      { gross: 2400.58, refund: 93, total: 2308 },
    ],
  ])("%s", (_name, cells, derived, row, parsed) => {
    const schema = buildInsertSchema(invoiceOf(cells, { derived }));
    expect<unknown>(schema.safeParse({ lines: [row] }).data?.["lines"]).toStrictEqual([parsed]);
  });
});
