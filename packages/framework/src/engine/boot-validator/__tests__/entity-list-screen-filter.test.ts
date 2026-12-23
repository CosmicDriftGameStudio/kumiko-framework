import { describe, expect, test } from "bun:test";
import { listScreen, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";

// Three layers of author-code validation: the field exists, `filterable: true`
// is set, and the operator matches the field type. A boot failure is preferable
// to a silently empty bucket or a Drizzle crash at runtime.
type Filter = {
  readonly field: string;
  readonly op: "eq" | "ne" | "lt" | "gt" | "lte" | "gte" | "in";
  readonly value: unknown;
};

const plain = { type: "text", allowPlaintext: "test fixture value, not personal data" };
const text = { ...plain, filterable: true };
const baseFields = { name: { ...text, sortable: true }, status: text, secret: plain };
const noteFields = { name: text, note: { ...text, tenantOwned: true } };
const mailFields = { name: text, mail: { ...text, tenantOwned: true, lookupable: true } };
const rankFields = { name: text, rank: { type: "number", filterable: true } };
const flagFields = { name: text, flag: { type: "boolean", filterable: true } };

const boot = (filter: Filter, fields: Record<string, unknown>) => () =>
  validateBoot([
    defineFeature("shop", (r) => {
      r.entity({ name: "product", fields: fields as never });
      r.screen(listScreen("product-list", "product", [{ field: "name" }], { filter }));
    }),
  ]);

describe("entityList screen-filter", () => {
  test.each<[string, Filter, Record<string, unknown>]>([
    ["existing filterable field", { field: "status", op: "eq", value: "active" }, baseFields],
    [
      "eq on a personal field with a blind index",
      { field: "mail", op: "eq", value: "a@example.com" },
      mailFields,
    ],
    ["gt on a number field (comparable)", { field: "rank", op: "gt", value: 5 }, rankFields],
    ["lte on a number field (comparable)", { field: "rank", op: "lte", value: 5 }, rankFields],
    ["gte on a number field (comparable)", { field: "rank", op: "gte", value: 5 }, rankFields],
    ["in with an array", { field: "status", op: "in", value: ["active", "pending"] }, baseFields],
    ["ne on a boolean", { field: "flag", op: "ne", value: true }, flagFields],
  ])("accepts %s", (_name, filter, fields) => {
    expect(boot(filter, fields)).not.toThrow();
  });

  test.each<[string, Filter, Record<string, unknown>, RegExp]>([
    [
      "an unknown field",
      { field: "ghost", op: "eq", value: "x" },
      baseFields,
      /filter references unknown field "ghost"/,
    ],
    [
      "a field that is not filterable",
      { field: "secret", op: "eq", value: "x" },
      baseFields,
      /filter references field "secret" which is not filterable/,
    ],
    [
      "a personal field (the list handler rejects it at runtime)",
      { field: "note", op: "eq", value: "x" },
      noteFields,
      /filter references field "note" which is encrypted, personal or secret/,
    ],
    [
      "in on a personal field with a blind index",
      { field: "mail", op: "in", value: ["a@example.com"] },
      mailFields,
      /filter references field "mail" which is encrypted, personal or secret/,
    ],
    [
      "lt on a text field",
      { field: "status", op: "lt", value: "x" },
      baseFields,
      /filter\.op "lt" is not allowed on field "status" \(type "text"\)/,
    ],
    [
      "lte on a text field",
      { field: "status", op: "lte", value: "x" },
      baseFields,
      /filter\.op "lte" is not allowed on field "status" \(type "text"\)/,
    ],
    [
      "in with a non-array value",
      { field: "status", op: "in", value: "active" },
      baseFields,
      /filter\.op "in" requires filter\.value to be a readonly array/,
    ],
    [
      "lt on a boolean",
      { field: "flag", op: "lt", value: true },
      flagFields,
      /filter\.op "lt" is not allowed on field "flag" \(type "boolean"\)/,
    ],
  ])("rejects %s", (_name, filter, fields, message) => {
    expect(boot(filter, fields)).toThrow(message);
  });
});
