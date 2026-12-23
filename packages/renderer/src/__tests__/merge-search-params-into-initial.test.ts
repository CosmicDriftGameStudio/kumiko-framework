import { describe, expect, spyOn, test } from "bun:test";
import type { EntityEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  consoleCallsFromNamespace,
  consoleCallsMentioning,
} from "@cosmicdrift/kumiko-testing/helpers";
import { buildInitialValues, mergeSearchParamsIntoInitial } from "../app/entity-edit-prefill.ts";
import { layoutFieldNames } from "../app/layout-fields.ts";
import { literalCurrencyOverrides } from "../app/money-currency.ts";

type FieldDef = {
  type?: string;
  default?: unknown;
  sensitive?: boolean;
  format?: string;
  options?: readonly string[];
  multiple?: boolean;
  schema?: Record<string, { type?: string; options?: readonly string[]; scale?: number }>;
  maxItems?: number;
};

function mergeWithAllFieldsUrlPrefillable(
  fields: Record<string, FieldDef>,
  searchParams: Record<string, string>,
  renderableFields?: ReadonlySet<string>,
  defaultCurrency?: string,
): Record<string, unknown> {
  return mergeSearchParamsIntoInitial(fields, {
    searchParams,
    urlPrefillFields: Object.keys(fields),
    ...(renderableFields !== undefined && { renderableFields }),
    ...(defaultCurrency !== undefined && { defaultCurrency }),
  });
}

const silenceWarnings = () => spyOn(console, "warn").mockImplementation(() => {});

function withSilencedWarnings(run: (warnSpy: ReturnType<typeof silenceWarnings>) => void): void {
  const warnSpy = silenceWarnings();
  try {
    run(warnSpy);
  } finally {
    warnSpy.mockRestore();
  }
}

// `raw === undefined` means the URL carries no param for the field.
function prefill(field: FieldDef, raw: string | undefined, defaultCurrency?: string): unknown {
  const searchParams: Record<string, string> = raw === undefined ? {} : { value: raw };
  return mergeWithAllFieldsUrlPrefillable(
    { value: field },
    searchParams,
    undefined,
    defaultCurrency,
  )["value"];
}

describe("mergeSearchParamsIntoInitial — urlPrefillFields allowlist", () => {
  const fields: Record<string, FieldDef> = {
    leaseId: { type: "text" },
    iban: { type: "text", default: "DE00" },
  };
  const fromUrl = (searchParams: Record<string, string>, urlPrefillFields?: string[]) =>
    mergeSearchParamsIntoInitial(fields, { searchParams, urlPrefillFields });
  const crafted = { leaseId: "l-1", iban: "attacker-iban" };

  test("a URL param for a declared field prefills it", () => {
    expect(fromUrl({ leaseId: "l-1" }, ["leaseId"])["leaseId"]).toBe("l-1");
  });

  test("a crafted link cannot prefill a field no navigate params declares", () => {
    expect(fromUrl(crafted, ["leaseId"])).toMatchObject({ leaseId: "l-1", iban: "DE00" });
  });

  test("no urlPrefillFields (screen not from buildAppSchema) prefills nothing from the URL", () => {
    expect(fromUrl(crafted, undefined)).toMatchObject({ leaseId: "", iban: "DE00" });
  });

  test("sensitive and password fields stay blocked even when allowlisted", () => {
    const gated: Record<string, FieldDef> = {
      secret: { type: "text", sensitive: true },
      apiToken: { type: "text", format: "password", default: "unset" },
    };
    const result = mergeSearchParamsIntoInitial(gated, {
      searchParams: { secret: "s", apiToken: "kpat_leak" },
      urlPrefillFields: ["secret", "apiToken"],
    });
    expect(result).toMatchObject({ secret: "", apiToken: "unset" });
  });
});

describe("mergeSearchParamsIntoInitial — handoffValues", () => {
  const fields: Record<string, FieldDef> = {
    iban: { type: "text" },
    amount: { type: "number", default: 0 },
    secret: { type: "text", sensitive: true },
    apiToken: { type: "text", format: "password" },
  };
  const handedOff = (
    handoffValues: Record<string, string>,
    drawerOverrides?: Record<string, unknown>,
  ) =>
    mergeSearchParamsIntoInitial(fields, {
      searchParams: {},
      urlPrefillFields: [],
      handoffValues,
      ...(drawerOverrides !== undefined && { drawerOverrides }),
    });

  test("handed-off values prefill fields outside urlPrefillFields, strings coerced by field type", () => {
    expect(handedOff({ iban: "DE12", amount: "42" })).toMatchObject({ iban: "DE12", amount: 42 });
  });

  test("handed-off values never reach sensitive or password fields", () => {
    const result = handedOff({ secret: "s", apiToken: "kpat_leak" });
    expect(result).toMatchObject({ secret: "", apiToken: "" });
  });

  test("drawer overrides win over a handoff for the same field", () => {
    const result = handedOff({ iban: "from-handoff" }, { iban: "from-row" });
    expect(result["iban"]).toBe("from-row");
  });

  test("an undefined drawer override keeps the field default", () => {
    const result = mergeSearchParamsIntoInitial(
      { active: { type: "boolean", default: true } },
      { searchParams: {}, urlPrefillFields: [], drawerOverrides: { active: undefined } },
    );
    expect(result["active"]).toBe(true);
  });
});

describe("mergeSearchParamsIntoInitial — coercion (every field URL-prefillable)", () => {
  const text: FieldDef = { type: "text" };
  const flag: FieldDef = { type: "boolean" };
  const sensitive: FieldDef = { type: "text", sensitive: true };
  const password: FieldDef = { type: "text", format: "password", default: "unset" };
  const countOr7: FieldDef = { type: "number", default: 7 };
  const qtyOr5: FieldDef = { type: "number", default: 5 };
  const money: FieldDef = { type: "money" };
  const roles: FieldDef = { type: "multiSelect" };
  const knownRoles: FieldDef = { type: "multiSelect", options: ["Admin", "User"] };
  const chf = (amount: number) => ({ amount, currency: "CHF" });
  const json = (value: unknown) => JSON.stringify(value);

  test.each<[string, FieldDef, string | undefined, unknown]>([
    ["a text field takes the raw string", text, "Alice", "Alice"],
    ["a number field coerces a numeric string", { type: "number" }, "42", 42],
    ["an invalid number string keeps the default", countOr7, "not-a-number", 7],
    ["a boolean field coerces 'true'", flag, "true", true],
    ["a boolean field coerces 'false'", flag, "false", false],
    ["a sensitive field ignores its param", sensitive, "secret", ""],
    ["a password-format field ignores its param", password, "kpat_leak", "unset"],
    ["no matching param keeps the default", { type: "number", default: 100 }, undefined, 100],
    ["money without a defaultCurrency takes a bare number (legacy)", money, "1999", 1999],
    ["money parses a JSON param without a defaultCurrency", money, json(chf(1999)), chf(1999)],
    ["money keeps a JSON 0 as 0", money, json(chf(0)), chf(0)],
    ["an empty number param does not become 0", countOr7, "", 7],
    ["a whitespace number param does not become 0", countOr7, "  ", 7],
    ["an overflowing number param keeps the default", qtyOr5, "1e999", 5],
    ["an 'Infinity' number param keeps the default", qtyOr5, "Infinity", 5],
    ["multiSelect wraps a single value", roles, "TenantAdmin", ["TenantAdmin"]],
    ["multiSelect splits a comma list", roles, "Admin,User", ["Admin", "User"]],
    ["multiSelect parses a JSON array", roles, json(["Admin", "Editor"]), ["Admin", "Editor"]],
    ["multiSelect defaults to [] when unset", roles, undefined, []],
    [
      "multiSelect JSON-parses a quoted string",
      roles,
      json("Berlin, Germany"),
      ["Berlin, Germany"],
    ],
    ["multiSelect drops unknown options", knownRoles, json(["Admin", "Hacker"]), ["Admin"]],
  ])("%s", (_label, field, raw, expected) => {
    expect(prefill(field, raw)).toEqual(expected);
  });

  const eurOr0: FieldDef = { type: "money", default: { amount: 0, currency: "EUR" } };
  const gbpOr500: FieldDef = { type: "money", default: { amount: 500, currency: "GBP" } };
  const zeroEur = { amount: 0, currency: "EUR" };
  const gbp500 = { amount: 500, currency: "GBP" };

  test.each<[string, FieldDef, string | undefined, string, unknown]>([
    [
      "a bare number gets the entityEdit shape",
      money,
      "1999",
      "USD",
      { amount: 1999, currency: "USD" },
    ],
    // Only the currency is seeded, so a typed 0 stays distinguishable.
    [
      "an optional field without a param seeds only currency",
      money,
      undefined,
      "USD",
      { currency: "USD" },
    ],
    ["a bare 0 stays 0", money, "0", "CHF", chf(0)],
    ["an explicit JSON currency wins", money, json(chf(1999)), "USD", chf(1999)],
    ["a non-finite number never becomes Infinity", eurOr0, "1e999", "EUR", zeroEur],
    ["an empty param does not become amount 0", gbpOr500, "", "EUR", gbp500],
    ["a whitespace param does not become amount 0", gbpOr500, "  ", "EUR", gbp500],
  ])("money with a defaultCurrency: %s", (_label, field, raw, currency, expected) => {
    expect(prefill(field, raw, currency)).toEqual(expected);
  });

  test("renderableFields set given: searchParam for a non-rendered field is ignored", () => {
    const fields: Record<string, FieldDef> = {
      status: { type: "text", default: "draft" },
      ownerId: { type: "text" },
    };
    const result = mergeWithAllFieldsUrlPrefillable(
      fields,
      { status: "approved", ownerId: "user-123" },
      new Set(["status"]),
    );
    expect(result).toMatchObject({ status: "approved", ownerId: "" });
  });

  test("renderableFields from a groups-only layout: searchParam on a group field is kept", () => {
    const screen: EntityEditScreenDefinition = {
      id: "s",
      type: "entityEdit",
      entity: "e",
      layout: { sections: [{ groups: [{ title: "g", fields: ["status"] }] }] },
    };
    const fields: Record<string, FieldDef> = { status: { type: "text", default: "draft" } };
    const result = mergeWithAllFieldsUrlPrefillable(
      fields,
      { status: "approved" },
      layoutFieldNames(screen),
    );
    expect(result["status"]).toBe("approved");
  });

  test("no renderableFields set given (undefined): behaves as before, all fields eligible", () => {
    const fields: Record<string, FieldDef> = { ownerId: { type: "text" } };
    const result = mergeWithAllFieldsUrlPrefillable(fields, { ownerId: "user-123" });
    expect(result["ownerId"]).toBe("user-123");
  });

  test("money-type field: bare number without a defaultCurrency keeps the number and warns", () => {
    withSilencedWarnings((warnSpy) => {
      const result = mergeWithAllFieldsUrlPrefillable({ price: money }, { price: "1999" });
      expect(result["price"]).toBe(1999);
      expect(consoleCallsMentioning(warnSpy, 'money field "price"')).toHaveLength(1);
    });
  });

  test.each([
    ["a broken shape", { amount: 5 }],
    ["a malformed currency code", { amount: 5, currency: "<script>" }],
  ])("money JSON with %s falls back to the default and warns", (_label, value) => {
    withSilencedWarnings((warnSpy) => {
      expect(prefill(eurOr0, json(value))).toEqual(zeroEur);
      expect(warnSpy).toHaveBeenCalled();
    });
  });

  test("money-type field: a non-finite bare number falls back to the default", () => {
    withSilencedWarnings((warnSpy) => {
      expect(prefill(eurOr0, "1e999")).toEqual(zeroEur);
      expect(consoleCallsFromNamespace(warnSpy, "kumiko")).toHaveLength(0);
    });
  });

  describe("embeddedList prefill", () => {
    const linesField = (extra: Partial<FieldDef> = {}): FieldDef => ({
      type: "embedded",
      multiple: true,
      schema: {
        accountId: { type: "text" },
        amount: { type: "money" },
        qty: { type: "number" },
        posted: { type: "boolean" },
        kind: { type: "select", options: ["debit", "credit"] },
      },
      ...extra,
    });
    const typedLines: FieldDef = {
      type: "embedded",
      multiple: true,
      schema: {
        rate: { type: "decimal", scale: 2 },
        due: { type: "date" },
        seen: { type: "timestamp" },
      },
    };
    const fullRows = [
      { accountId: "bank", amount: 1299, qty: 2, posted: true, kind: "debit" },
      { accountId: "cash", amount: -1299, qty: 1, posted: false, kind: "credit" },
    ];
    const typedRows = [{ rate: 1.25, due: "2020-06-01", seen: "2020-06-01T10:00:00Z" }];
    const signed = [{ accountId: "bank", amount: -4200 }];
    const bankOnly = [{ accountId: "bank" }];

    test.each<[string, FieldDef, string | undefined, unknown]>([
      ["a JSON row list from params.map arrives complete", linesField(), json(fullRows), fullRows],
      ["money cells stay signed minor-unit integers", linesField(), json(signed), signed],
      ["decimal, date and timestamp cells arrive complete", typedLines, json(typedRows), typedRows],
      [
        "undeclared row keys are dropped",
        linesField(),
        json([{ accountId: "bank", secretFlag: "yes" }]),
        bankOnly,
      ],
      ["no matching param defaults to an empty array", linesField(), undefined, []],
      ["a sensitive list ignores the param", linesField({ sensitive: true }), json(bankOnly), []],
    ])("%s", (_label, field, raw, expected) => {
      expect(prefill(field, raw)).toEqual(expected);
    });

    test("a fractional money cell rejects the whole prefill and warns", () => {
      withSilencedWarnings((warnSpy) => {
        const lines = json([{ accountId: "bank", amount: 12.99 }]);
        const result = mergeWithAllFieldsUrlPrefillable({ lines: linesField() }, { lines });
        expect(result["lines"]).toEqual([]);
        expect(consoleCallsMentioning(warnSpy, 'field "lines"')).toHaveLength(1);
      });
    });

    const afterGoodRow = (badRow: object) => json([{ rate: 1.25 }, badRow]);
    const threeRows = json([{ accountId: "a" }, { accountId: "b" }, { accountId: "c" }]);

    test.each<[string, FieldDef, string]>([
      ["a decimal with more places than its scale", typedLines, afterGoodRow({ rate: 1.23456 })],
      ["a date that is not an ISO date", typedLines, afterGoodRow({ due: "foo" })],
      ["a timestamp that is not an ISO instant", typedLines, afterGoodRow({ seen: "yesterday" })],
      ["a calendar-invalid date", typedLines, afterGoodRow({ due: "2020-02-31" })],
      ["an offset instead of Z", typedLines, afterGoodRow({ seen: "2020-06-01T10:00:00+02:00" })],
      ["a decimal beyond the safe-integer range", typedLines, afterGoodRow({ rate: 1e15 })],
      ["a non-JSON param", linesField(), "not-json-at-all"],
      ["a JSON object instead of an array", linesField(), json({ accountId: "bank" })],
      ["a row that is not an object", linesField(), json([1, 2])],
      [
        "a select cell outside the options",
        linesField(),
        json([{ accountId: "bank", kind: "sudo" }]),
      ],
      ["more rows than maxItems", linesField({ maxItems: 2 }), threeRows],
    ])("%s leaves the field empty and warns", (_label, field, raw) => {
      withSilencedWarnings((warnSpy) => {
        expect(prefill(field, raw)).toEqual([]);
        expect(warnSpy).toHaveBeenCalled();
      });
    });

    test("a __proto__ key in a row pollutes nothing", () => {
      const result = prefill(linesField(), '[{"accountId":"bank","__proto__":{"polluted":true}}]');
      expect(result).toEqual(bankOnly);
      expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
      expect(Object.getPrototypeOf((result as unknown[])[0])).toBe(Object.prototype);
    });
  });
});

// An entity-less form screen passes no `defaultCurrency`, so previously
// the money branch fell through to a bare `0` that the handler's zod schema
// rejected. `literalCurrencyOverrides` resolves a declared literal source with
// no query; configEdit's plain-number contract depends on getting neither.
describe("money currency sources on an entity-less form", () => {
  const amountField = (currency?: unknown): Record<string, FieldDef> => ({
    amount: { type: "money", ...(currency !== undefined && { currency }) } as FieldDef,
  });

  const requiredChf = {
    type: "money",
    required: true,
    currency: { kind: "literal", code: "CHF" },
  } as FieldDef;

  test("a required money field seeds only the literal currency, never an amount, without any defaultCurrency", () => {
    const fields = { amount: requiredChf };
    const result = mergeSearchParamsIntoInitial(fields, {
      searchParams: {},
      urlPrefillFields: [],
      moneyCurrencyOverrides: literalCurrencyOverrides(fields),
    });
    expect(result["amount"]).toEqual({ currency: "CHF" });
  });

  test("a literal source also carries into a URL-prefilled amount", () => {
    const fields = amountField({ kind: "literal", code: "CHF" });
    const result = mergeSearchParamsIntoInitial(fields, {
      searchParams: { amount: "4250" },
      urlPrefillFields: ["amount"],
      moneyCurrencyOverrides: literalCurrencyOverrides(fields),
    });
    expect(result["amount"]).toEqual({ amount: 4250, currency: "CHF" });
  });

  test("literalCurrencyOverrides ignores tenant-declared and undeclared money fields", () => {
    expect(literalCurrencyOverrides(amountField({ kind: "tenant" }))).toEqual({});
    expect(literalCurrencyOverrides(amountField())).toEqual({});
  });

  test("configEdit stays on the plain-number contract: no overrides, no currency wrapper", () => {
    expect(buildInitialValues({ amount: requiredChf })["amount"]).toBe(0);
  });

  test("entityEdit: defaultCurrency seeds only the currency, for required and optional fields alike", () => {
    const required: Record<string, FieldDef> = {
      amount: { type: "money", required: true } as FieldDef,
    };
    expect(buildInitialValues(required, "USD")["amount"]).toEqual({ currency: "USD" });
    expect(buildInitialValues(amountField(), "USD")["amount"]).toEqual({ currency: "USD" });
  });
});

describe("mergeSearchParamsIntoInitial: multi reference", () => {
  const fields: Record<string, FieldDef> = { contactIds: { type: "reference", multiple: true } };
  const prefilled = (raw: string) =>
    mergeWithAllFieldsUrlPrefillable(fields, { contactIds: raw })["contactIds"];

  test("a single id becomes a one-element list", () => {
    expect(prefilled("c1")).toEqual(["c1"]);
  });

  test("a comma list and a JSON array become several ids", () => {
    expect(prefilled("c1, c2")).toEqual(["c1", "c2"]);
    expect(prefilled('["c1","c2"]')).toEqual(["c1", "c2"]);
  });

  test("an empty param gives no ids", () => {
    expect(prefilled("")).toEqual([]);
  });
});
