// Money carries minor units from the widget to the server schema and back: the view model, RenderField
// and the real insert and update schemas, without a hand-built payload in between. The widget's own
// minor-units math is pinned in web/primitives/__tests__/money-input.test.tsx.

import { describe, expect, test } from "bun:test";
import { rehydrateMoney } from "@cosmicdrift/kumiko-framework/db";
import {
  buildInsertSchema,
  buildUpdateSchema,
  createEmbeddedListField,
  createEntity,
  createMoneyField,
} from "@cosmicdrift/kumiko-framework/engine";
import type { EntityDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { buildInitialValues } from "../../app/entity-edit-prefill.ts";
import { fieldOf, showField } from "./_render-field-stage.tsx";

const priceItem = (defaultCurrency: string): EntityDefinition => ({
  name: "priceItem",
  fields: { price: { type: "money", required: true } },
  defaultCurrency,
});

const showPrice = (entity: EntityDefinition, values: Readonly<Record<string, unknown>>) => {
  const { inputOf, changes } = showField(fieldOf(entity, "price", values), { locale: "de-DE" });
  return { input: inputOf("money"), changes };
};

const storedPrice = (entity: EntityDefinition, price: number) =>
  rehydrateMoney({ price, priceCurrency: entity.defaultCurrency }, entity);

describe("a money field", () => {
  const dollars = priceItem("USD");

  test("create: a zero amount in the default currency is valid", () => {
    const price = { amount: 0, currency: "USD" };
    expect(buildInsertSchema(dollars).safeParse({ price }).success).toBe(true);
  });

  // The create form starts from buildInitialValues: a currency without an amount.
  test("create: the untouched field is empty, not 0.00", () => {
    const initial = buildInitialValues(dollars.fields, "USD");
    expect(showPrice(dollars, initial).input.value).toBe("");
  });

  test.each<[string, EntityDefinition, object, number | "", number, typeof buildInsertSchema]>([
    ["create", dollars, {}, "", 1299, buildInsertSchema],
    ["update", dollars, storedPrice(dollars, 1299), 1299, 1500, buildUpdateSchema],
    [
      "JPY has no decimals and is not scaled by 100",
      priceItem("JPY"),
      storedPrice(priceItem("JPY"), 500),
      500,
      500,
      buildInsertSchema,
    ],
  ])("%s: the edited amount is a valid payload", (_name, entity, values, shown, amount, schema) => {
    const { input, changes } = showPrice(entity, { ...values });
    expect(input.value).toBe(shown);
    input.onChange(amount);
    const price = { amount, currency: entity.defaultCurrency };
    expect(changes).toEqual([price]);
    expect(schema(entity).safeParse({ price })).toMatchObject({ success: true, data: { price } });
  });

  test("the currency of the record wins over the default of the entity", () => {
    const { input, changes } = showPrice(priceItem("EUR"), {
      price: { amount: 500, currency: "JPY" },
    });
    expect(input).toMatchObject({ currency: "JPY", value: 500 });
    input.onChange(500);
    expect(changes).toEqual([{ amount: 500, currency: "JPY" }]);
  });

  test("the server schema strips an extra key instead of rejecting the payload", () => {
    const price = { amount: 1299, currency: "USD" };
    const result = buildUpdateSchema(dollars).safeParse({ price: { ...price, unexpected: 1 } });
    expect(result).toMatchObject({ success: true });
    expect(result.data?.["price"]).toEqual(price);
  });
});

// A list row carries a bare number, the head field `{ amount, currency }`; totalsMatch compares them.
describe("one invoice, one money unit in the total and in the lines", () => {
  const invoice = createEntity({
    name: "invoice",
    table: "Invoices",
    fields: {
      total: createMoneyField({ required: true }),
      lines: createEmbeddedListField(
        { amount: { type: "money", required: true } },
        { totalsMatch: { amount: "total" } },
      ),
    },
    defaultCurrency: "EUR",
  });

  /** Types an amount into one line and returns the lines the form then holds. */
  function enterLine(lines: unknown, rowIndex: number, amount: number): unknown {
    const { embeddedLists, changes } = showField(fieldOf(invoice, "lines", { lines }), {
      featureName: "shop",
    });
    embeddedLists.at(-1)?.onCellChange(rowIndex, "amount", amount);
    return changes.at(-1);
  }

  function enterTotal(amount: number): unknown {
    const { inputOf, changes } = showField(fieldOf(invoice, "total", {}));
    inputOf("money").onChange(amount);
    return changes.at(-1);
  }

  test("a crooked total that equals the sum of the lines is valid", () => {
    const first = enterLine([{}, {}], 0, 100_000);
    expect(first).toEqual([{ amount: 100_000 }, {}]);
    const lines = enterLine(first, 1, 23_456);
    expect(lines).toEqual([{ amount: 100_000 }, { amount: 23_456 }]);
    const total = enterTotal(123_456);
    expect(total).toEqual({ amount: 123_456, currency: "EUR" });
    expect(buildInsertSchema(invoice).safeParse({ total, lines }).success).toBe(true);
  });

  test("a wrong total is rejected at the lines", () => {
    const lines = enterLine([{}], 0, 100_000);
    expect(lines).toEqual([{ amount: 100_000 }]);
    const total = enterTotal(50_000);
    expect(total).toEqual({ amount: 50_000, currency: "EUR" });
    const result = buildInsertSchema(invoice).safeParse({ total, lines });
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toContain("lines");
  });
});
