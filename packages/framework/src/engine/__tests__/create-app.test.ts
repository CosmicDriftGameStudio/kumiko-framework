import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { createTenantConfig } from "../config-helpers.ts";
import { createApp } from "../create-app.ts";
import {
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createMoneyField,
  createSelectField,
  createTextField,
} from "../factories.ts";
import { defineFeature } from "../index.ts";
import type { EntityDefinition } from "../types/fields.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { stubWrite, textEntity } from "./boot-fixtures.ts";

type Setup = Parameters<typeof defineFeature>[1];

function bootingApp(
  feature: FeatureDefinition,
  options: Partial<Parameters<typeof createApp>[0]> = {},
) {
  return () => createApp({ roles: ["Admin"], features: [feature], ...options });
}

function entityOf(
  name: string,
  fields: EntityDefinition["fields"],
  extra: Partial<EntityDefinition> = {},
): EntityDefinition {
  return createEntity({ ...extra, name, table: `${name}s`, fields });
}

const withEntity = (entity: EntityDefinition) =>
  defineFeature("test", (r) => {
    r.entity(entity);
  });

const eur = { defaultCurrency: "EUR" };
const literalCurrency = (code: string, kind = "literal") =>
  entityOf("invoice", { total: { type: "money", currency: { kind, code } } } as never, eur);

describe("createApp", () => {
  const access = { roles: ["SuperAdmin"] };
  const configKey = (role: string) => createTenantConfig("number", { write: [role] });

  test.each<[string, Setup]>([
    ["write handler", (r) => r.writeHandler(stubWrite("admin.action", { access }))],
    [
      "stream handler",
      (r) => {
        const handler = async function* () {};
        r.streamHandler({ name: "admin.tail", schema: z.object({}), handler, access });
      },
    ],
    ["config key", (r) => r.config({ keys: { vat: configKey("SuperAdmin") } })],
  ])("a role on a %s must be declared by the app", (_case, setup) => {
    const feature = defineFeature("admin", setup);
    expect(bootingApp(feature)).toThrow(/unknown role.*SuperAdmin/i);
    expect(bootingApp(feature, { roles: ["Admin", "SuperAdmin"] })).not.toThrow();
  });

  test("config keys may name the built-in role 'system'", () => {
    const feature = defineFeature("invoicing", (r) => {
      r.config({ keys: { vat: configKey("system") } });
    });
    expect(bootingApp(feature)).not.toThrow();
  });

  test("the app carries registry, soft-delete default and the extended currency list", () => {
    const feature = withEntity(textEntity("item", ["name"], "Items"));
    const app = bootingApp(feature, { currencies: ["BHD", "SAR"] })();
    expect(app.registry.getFeature("test")?.name).toBe("test");
    expect(app.softDeleteDefault).toBe(true);
    for (const currency of ["EUR", "BHD", "SAR"]) expect(app.currencies).toContain(currency);
    expect(bootingApp(feature, { softDelete: false })().softDeleteDefault).toBe(false);
  });

  const requiredTotal = { total: createMoneyField({ required: true }) };
  const textSchema = { type: "text" as const, allowPlaintext: "fixture" };
  const doc = (fields: EntityDefinition["fields"]) => entityOf("doc", fields);
  const embedded = (...args: Parameters<typeof createEmbeddedField>) =>
    doc({ meta: createEmbeddedField(...args) });
  const lines = (...args: Parameters<typeof createEmbeddedListField>) =>
    doc({ lines: createEmbeddedListField(...args) });
  const matching = (
    fields: EntityDefinition["fields"],
    ...args: Parameters<typeof createEmbeddedListField>
  ) => entityOf("invoice", { ...fields, lines: createEmbeddedListField(...args) }, eur);
  const select = (options: readonly string[]) => createSelectField({ options });
  const withTransitions = (
    fields: EntityDefinition["fields"],
    transitions: EntityDefinition["transitions"],
  ) => entityOf("invoice", fields, { transitions });
  const title = { title: createTextField({ personal: false, reason: "test_fixture" }) };

  test.each<[string, EntityDefinition, string | RegExp]>([
    [
      "money field without defaultCurrency",
      entityOf("invoice", requiredTotal),
      "has money fields but no defaultCurrency",
    ],
    [
      "literal currency code outside the currencies list",
      literalCurrency("EURO"),
      /code: "EURO" \} which is not in the currencies list/,
    ],
    [
      "unknown currency kind",
      literalCurrency("CHF", "literall"),
      /unknown currency kind "literall"/,
    ],
    // hasMoneyField once saw only top-level fields; nested money then rendered as EUR.
    [
      "money only nested in an embedded list, no defaultCurrency",
      entityOf("invoice", {
        lines: createEmbeddedListField({ amount: { type: "money", required: true } }),
      }),
      "has money fields but no defaultCurrency",
    ],
    [
      "unknown defaultCurrency",
      entityOf("invoice", { total: createMoneyField() }, { defaultCurrency: "FAKE" }),
      'defaultCurrency "FAKE" which is not in the currencies list',
    ],
    ["embedded field with empty schema", embedded({} as never), "empty schema"],
    [
      "embedded sub-field with invalid type",
      embedded({ street: { type: "embedded" as never } }),
      'invalid type "embedded"',
    ],
    [
      "embedded sub-field with unknown type",
      embedded({ street: { type: "uuid" as never } }),
      'invalid type "uuid"',
    ],
    [
      "embedded select sub-field with empty options",
      lines({ status: { type: "select", options: [] } }),
      "has empty options",
    ],
    [
      "embedded-list minItems greater than maxItems",
      lines({ accountId: textSchema }, { minItems: 3, maxItems: 1 }),
      "greater than maxItems",
    ],
    [
      "embedded-list required:true with minItems:0",
      lines({ accountId: textSchema }, { required: true, minItems: 0 }),
      "required:true and minItems:0",
    ],
    [
      "derived cell reading an unknown sub-field",
      lines(
        { qty: { type: "number" }, price: { type: "number" }, total: { type: "number" } },
        { derived: { total: { op: "multiply", from: ["qty", "unknownField"] } } },
      ),
      'derived cell "total" reading unknown sub-field "unknownField"',
    ],
    [
      "totals naming a non-numeric sub-field",
      lines({ label: textSchema, amount: { type: "number" } }, { totals: ["label"] }),
      'lists "label" in totals, but it is not a number/money/decimal sub-field',
    ],
    [
      "labelled totals entry with an empty from",
      lines({ amount: { type: "number" } }, { totals: [{ label: "doc.net", from: [] }] }),
      'totals entry "doc.net" with an empty "from"',
    ],
    [
      "labelled totals entry naming an unknown sub-field",
      lines(
        { amount: { type: "number" } },
        { totals: [{ label: "doc.gross", from: ["amount", "vatAmount"] }] },
      ),
      'lists "vatAmount" in totals, but it is not a number/money/decimal sub-field',
    ],
    [
      "totalsMatch on a non-money sub-field",
      matching(requiredTotal, { qty: { type: "number" } }, { totalsMatch: { qty: "total" } }),
      'has a totalsMatch entry for "qty", which is not a money sub-field',
    ],
    [
      "totalsMatch onto a non-money sibling field",
      matching(title, { amount: { type: "money" } }, { totalsMatch: { amount: "title" } }),
      'mapping "amount" to sibling field "title", which is not a money field on entity "invoice"',
    ],
    [
      "totalsMatch onto a missing sibling field",
      matching({}, { amount: { type: "money" } }, { totalsMatch: { amount: "ghostTotal" } }),
      'mapping "amount" to sibling field "ghostTotal", which is not a money field on entity "invoice"',
    ],
    [
      "totalsMatch on a plain (non-list) embedded field",
      entityOf(
        "invoice",
        {
          ...requiredTotal,
          meta: createEmbeddedField(
            { amount: { type: "money" } },
            { totalsMatch: { amount: "total" } },
          ),
        },
        eur,
      ),
      "which is only valid on an embedded LIST field (multiple: true)",
    ],
    [
      "transitions on a non-select field",
      withTransitions(title, { title: { a: ["b"] } }),
      'type is "text" (must be "select")',
    ],
    [
      "transitions to an unknown state",
      withTransitions(
        { status: select(["draft", "sent", "paid"]) },
        { status: { draft: ["sent"], sent: ["paid"], paid: ["unknown_state"] } },
      ),
      '"unknown_state"',
    ],
    [
      "transitions for an unknown field",
      withTransitions(title, { nonExistent: { a: ["b"] } }),
      'unknown field "nonExistent"',
    ],
  ])("rejects %s", (_name, entity, message) => {
    expect(bootingApp(withEntity(entity))).toThrow(message);
  });

  test.each<[string, EntityDefinition, string[]]>([
    ["a literal currency code from the currencies list", literalCurrency("EUR"), []],
    [
      "currency kind 'tenant'",
      entityOf("invoice", { total: { type: "money", currency: { kind: "tenant" } } } as never, eur),
      [],
    ],
    ["a money field with valid defaultCurrency", entityOf("invoice", requiredTotal, eur), []],
    [
      "a custom currency added to app config",
      entityOf("invoice", { total: createMoneyField() }, { defaultCurrency: "BHD" }),
      ["BHD"],
    ],
    [
      "an embedded field with all sub-field types",
      entityOf(
        "doc",
        {
          meta: createEmbeddedField({
            label: { ...textSchema, required: true },
            count: { type: "number" },
            active: { type: "boolean" },
            created: { type: "date" },
            amount: { type: "money" },
            qty: { type: "decimal", scale: 3 },
          }),
        },
        // meta.amount is nested money, so it needs a defaultCurrency like a top-level one.
        eur,
      ),
      [],
    ],
    [
      "a valid totalsMatch entry",
      matching(requiredTotal, { amount: { type: "money" } }, { totalsMatch: { amount: "total" } }),
      [],
    ],
    [
      "transitions matching the select options",
      withTransitions(
        { status: select(["draft", "sent", "paid", "cancelled"]) },
        { status: { draft: ["sent"], sent: ["paid", "cancelled"], paid: [], cancelled: [] } },
      ),
      [],
    ],
  ])("accepts %s", (_name, entity, currencies) => {
    expect(bootingApp(withEntity(entity), { currencies })).not.toThrow();
  });

  test("rejects an unknown literal code on an actionForm screen field too", () => {
    const feature = defineFeature("test", (r) => {
      r.writeHandler(stubWrite("invoice:pay", { schema: { _type: "stub" } as never }));
      r.screen({
        id: "invoice-pay",
        type: "actionForm",
        handler: "test:write:invoice:pay",
        fields: { amount: { type: "money", currency: { kind: "literal", code: "EURO" } } } as never,
        layout: { sections: [{ title: "Pay", fields: ["amount"] }] } as never,
      });
    });
    expect(bootingApp(feature)).toThrow(
      /Screen "invoice-pay" in feature "test", money field "amount"/,
    );
  });

  test("rejects decimal sub-field with invalid scale", () => {
    const withScale = (scale: number) =>
      bootingApp(withEntity(embedded({ qty: { type: "decimal", scale } })));
    for (const scale of [-1, 1.5, 16]) {
      expect(withScale(scale)).toThrow(`invalid scale ${scale}`);
    }
    expect(withScale(3)).not.toThrow();
  });
});
