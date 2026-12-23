import { expect, test } from "bun:test";
import { textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { createDerivedField, createEntity, createTextField } from "../../factories.ts";

const plaintext = { allowPlaintext: "test fixture value, not personal data" };

test("rejects longText field in entity.indexes (longText is not indexable)", () => {
  // Prevents a BTREE index from being built on a 1-MB text column, which could
  // cause severe performance problems when dereferencing TOAST pages. `longText`
  // is semantically non-indexable, consistent with the type-level `sortable=false`.
  const features = [
    defineFeature("a", (r) => {
      r.entity(
        createEntity({
          name: "doc",
          table: "Docs",
          fields: {
            body: { type: "longText", ...plaintext },
            title: { type: "text", ...plaintext },
          },
          indexes: [{ columns: ["title", "body"] }],
        }),
      );
    }),
  ];
  expect(() => validateBoot(features)).toThrow(/body.*longText.*cannot be indexed/i);
});

const extendedItem = (column: string) =>
  defineFeature("a", (r) => {
    r.entity(textEntity("item", ["name"], "Items"));
    r.extendsRegistrar("custom", {
      extendSchema: () => ({ [column]: { type: "text" as const, ...plaintext } }),
    });
  });

const derivedItem = (key: string) =>
  defineFeature("a", (r) => {
    r.entity(
      createEntity({
        name: "item",
        table: "Items",
        fields: { status: createTextField({ personal: false, reason: "test_fixture" }) },
        derivedFields: { [key]: createDerivedField({ valueType: "text", derive: () => "x" }) },
      }),
    );
  });

test.each<[string, ReturnType<typeof defineFeature>, RegExp]>([
  [
    "an extendSchema column conflicts with an existing field",
    extendedItem("name"),
    /extendSchema column "name" conflicts.*entity "item"/i,
  ],
  [
    "a derivedFields key conflicts with a stored field",
    derivedItem("status"),
    /entity "item".*derivedFields key "status".*conflicts/i,
  ],
])("throws when %s", (_name, feature, message) => {
  expect(() => validateBoot([feature])).toThrow(message);
});

test.each<[string, ReturnType<typeof defineFeature>]>([
  ["derivedFields keys don't conflict with stored fields", derivedItem("statusLabel")],
  ["extendSchema adds a non-conflicting column", extendedItem("extra")],
])("passes when %s", (_name, feature) => {
  expect(() => validateBoot([feature])).not.toThrow();
});
