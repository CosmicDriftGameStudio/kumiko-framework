import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { FormFieldDerivation } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { validateBoot as validateBootRaw } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { createEmbeddedListField, createTextField } from "../factories.ts";
import { withFormDerivations } from "../with-form-derivations.ts";
import { stubWrite } from "./boot-fixtures.ts";

const currency = { kind: "literal", code: "EUR" } as const;

const fields = {
  note: createTextField({ personal: false, reason: "test fixture" }),
  lines: createEmbeddedListField({
    amount: { type: "money", required: true },
    label: { type: "text", allowPlaintext: "test fixture value, not personal data" },
  }),
  single: { type: "embedded", schema: { amount: { type: "money" } } },
  net: { type: "money", currency },
  vat: { type: "money", currency },
  gross: { type: "money", currency },
  rate: { type: "decimal", precision: 5, scale: 2 },
  count: { type: "number" },
  plain: { type: "number" },
} as const;

type Wrap = "own" | "foreign" | "none";

const sum = (...from: string[]) => ({ op: "sum" as const, from });
const multiply = (...from: string[]) => ({ op: "multiply" as const, from });
const percent = (...from: string[]) => ({ op: "percent" as const, from });
const listSum = (list: string, cell: string) => ({ op: "listSum" as const, list, cell });

function boot(derive: Record<string, FormFieldDerivation>, wrap: Wrap = "own"): void {
  const screen = {
    id: "receive",
    type: "actionForm",
    handler: "shop:write:receive",
    fields,
    derive,
    layout: { sections: [{ fields: Object.keys(fields) }] } as never,
  } as const;
  const base = z.object({});
  const schema =
    wrap === "none"
      ? base
      : withFormDerivations(base, wrap === "own" ? screen : { fields, derive: { ...derive } });
  const feature = defineFeature("shop", (r) => {
    r.writeHandler(stubWrite("receive", { schema }));
    r.screen(screen);
  });
  validateBootRaw(withBootValidatorFixture([feature]));
}

describe("validateBoot — actionForm derive", () => {
  test("a valid listSum with whenEmpty and a sum boots", () => {
    expect(() =>
      boot({
        net: listSum("lines", "amount"),
        vat: {
          ...listSum("lines", "amount"),
          whenEmpty: { op: "percent", from: ["net", "rate"] },
        },
        gross: sum("net", "vat"),
      }),
    ).not.toThrow();
  });

  test.each<[string, Wrap]>([
    ["not wrapped with withFormDerivations", "none"],
    ["wrapped with another screen's derive", "foreign"],
  ])("rejects a handler schema %s", (_case, wrap) => {
    expect(() => boot({ net: listSum("lines", "amount") }, wrap)).toThrow(
      /withFormDerivations\(schema, screen\)/,
    );
  });

  test.each<[string, Record<string, FormFieldDerivation>, RegExp]>([
    ["unknown target key", { ghost: sum("net") }, /key "ghost" is not a field/],
    ["non-numeric target", { note: sum("net") }, /must be money, number or decimal/],
    ["unknown source", { net: sum("ghost") }, /unknown source field "ghost"/],
    ["percent with three sources", { net: percent("vat", "gross", "vat") }, /exactly two sources/],
    ["unknown list", { net: listSum("ghost", "amount") }, /unknown list field/],
    ["list is not an embedded list", { net: listSum("single", "amount") }, /embedded list field/],
    [
      "cell is not numeric",
      { net: listSum("lines", "label") },
      /money, number or decimal sub-field/,
    ],
    ["text source", { net: sum("note") }, /source "note" must be money, number or decimal/],
    ["sum over money and number", { net: sum("vat", "plain") }, /all money or all number\/decimal/],
    ["money sum into a number target", { count: sum("vat", "gross") }, /needs a money target/],
    [
      "number sum into a money target",
      { net: sum("plain", "count") },
      /needs a number\/decimal target/,
    ],
    [
      "multiply of two money sources",
      { net: multiply("vat", "gross") },
      /at most one money source/,
    ],
    ["percent with a money rate", { net: percent("rate", "vat") }, /not the rate/],
    [
      "money multiply into a number target",
      { count: multiply("vat", "plain") },
      /money exactly when/,
    ],
    [
      "listSum of a money cell into a number target",
      { count: listSum("lines", "amount") },
      /needs a money target/,
    ],
    ["cycle", { net: sum("vat"), vat: sum("net") }, /cycle/],
  ])("rejects %s", (_case, derive, message) => {
    expect(() => boot(derive)).toThrow(message);
  });

  test("rejects a nested listSum in whenEmpty", () => {
    const nested = {
      ...listSum("lines", "amount"),
      whenEmpty: listSum("lines", "amount"),
    } as unknown as FormFieldDerivation;
    expect(() => boot({ net: nested })).toThrow(/whenEmpty must not be a listSum/);
  });
});
