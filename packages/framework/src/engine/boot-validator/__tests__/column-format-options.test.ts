import { describe, expect, test } from "bun:test";
import { booting, listScreen, ruleIdsOf } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { createEntity, createSelectField } from "../../factories.ts";
import {
  validateBooleanTones,
  validateEnumOptionTones,
  validateFormatSpecOptions,
} from "../screens-lists.ts";

type ColumnCheck = typeof validateBooleanTones;
type Renderer = Record<string, unknown> & { readonly format: string };
const checking = (check: ColumnCheck, renderer: Renderer) => () =>
  check("p", { field: "status", renderer });

const enumTones = (tones: Record<string, string>) =>
  checking(validateEnumOptionTones, { format: "enumOption", keyPrefix: "s.", tones });
const boolean = (options: Record<string, string>) =>
  checking(validateBooleanTones, { format: "boolean", ...options });
const currency = (amountIn: string) =>
  checking(validateFormatSpecOptions, { format: "currency", currency: "BRL", amountIn });
const unit = (digits: Record<string, number>) =>
  checking(validateFormatSpecOptions, { format: "unit", unit: "kg", ...digits });

test.each<[string, () => void]>([
  ["known enum tones", enumTones({ ok: "ok", failed: "bad" })],
  [
    "a boolean tone with its label",
    boolean({ trueLabel: "Parked", trueTone: "warn", falseLabel: "Active" }),
  ],
  ["a known amountIn", currency("major")],
  ["a valid digit range", unit({ minimumFractionDigits: 1, maximumFractionDigits: 3 })],
])("accepts %s", (_name, check) => {
  expect(check).not.toThrow();
});

test.each<[string, () => void, RegExp]>([
  [
    "an unknown enum tone",
    enumTones({ failed: "danger" }),
    /column "status" has enumOption tones danger/,
  ],
  [
    "a boolean tone without its label",
    boolean({ falseTone: "ok", trueLabel: "Yes" }),
    /sets falseTone without falseLabel/,
  ],
  ["an unknown boolean tone", boolean({ trueLabel: "Yes", trueTone: "danger" }), /trueTone danger/],
  ["an unknown amountIn", currency("Major"), /amountIn Major/],
  ["fraction digits out of range", unit({ maximumFractionDigits: 21 }), /maximumFractionDigits 21/],
  [
    "inverted fraction digits",
    unit({ minimumFractionDigits: 3, maximumFractionDigits: 1 }),
    /minimumFractionDigits 3 above maximumFractionDigits 1/,
  ],
])("rejects %s", (_name, check, message) => {
  expect(check).toThrow(message);
});

// The boot is the net for configs the type system never sees, so the renderer is untyped.
describe("the label source of an enumOption column", () => {
  const RULE_ID = "screen/enum-option-label-source-invalid";
  const optionsOf = "shop:order.status";
  const bootingWith = (source: Record<string, string>) =>
    booting("shop", (r) => {
      const status = createSelectField({ options: ["open", "done"], sortable: true });
      r.entity(createEntity({ name: "order", fields: { status, note: plaintextText } }));
      const renderer = { format: "enumOption", ...source };
      r.screen(listScreen("order-list", "order", [{ field: "status", renderer } as never]));
    });

  test("optionsOf naming a select field boots", () => {
    expect(bootingWith({ optionsOf })).not.toThrow();
  });

  test.each<[string, Record<string, string>]>([
    ["an unknown field", { optionsOf: "shop:order.statuss" }],
    ["a text field", { optionsOf: "shop:order.note" }],
    ["a ref without the feature", { optionsOf: "order.status" }],
    ["keyPrefix and optionsOf together", { keyPrefix: "x:", optionsOf }],
    ["neither keyPrefix nor optionsOf", {}],
  ])("%s is rejected", (_name, source) => {
    expect(ruleIdsOf(bootingWith(source))).toContain(RULE_ID);
  });
});
