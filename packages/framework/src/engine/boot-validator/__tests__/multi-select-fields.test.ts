import { describe, expect, test } from "bun:test";
import { validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createMultiSelectField } from "../../factories.ts";

describe("multiSelect fields", () => {
  const featuresWith = (options: Parameters<typeof createMultiSelectField>[0]) => [
    defineFeature("driver", (r) => {
      r.entity(
        createEntity({ name: "profile", fields: { tags: createMultiSelectField(options) } }),
      );
    }),
  ];
  const AB = ["a", "b"] as const;
  const ABC = ["a", "b", "c"] as const;

  test.each<[string, Parameters<typeof createMultiSelectField>[0]]>([
    ["non-empty options", { options: ABC }],
    ["a default that is a subset of options", { options: ABC, default: ["a", "c"] }],
    [
      "display: checkboxes with columns and maxRows",
      { options: ABC, display: "checkboxes", columns: 2, maxRows: 3 },
    ],
  ])("accepts %s", (_name, field) => {
    expect(() => validateBoot(featuresWith(field))).not.toThrow();
  });

  test.each<[string, Parameters<typeof createMultiSelectField>[0], RegExp]>([
    // The factory's generic widens `[]` to `never[]`, so the cast keeps the empty case typed.
    ["empty options", { options: [] as readonly string[] }, /empty options/],
    ["a default not in options", { options: AB, default: ["c"] as never }, /not a valid option/],
    [
      "columns without display: checkboxes",
      { options: AB, columns: 2 },
      /columns.*display.*checkboxes/,
    ],
    [
      "columns when display is explicitly dropdown",
      { options: AB, display: "dropdown", columns: 2 },
      /columns.*display.*checkboxes/,
    ],
    [
      "maxRows without display: checkboxes",
      { options: AB, maxRows: 3 },
      /maxRows.*display.*checkboxes/,
    ],
    ["maxRows below 1", { options: AB, display: "checkboxes", maxRows: 0 }, /invalid maxRows/],
    [
      "a non-integer maxRows",
      { options: AB, display: "checkboxes", maxRows: 1.5 },
      /invalid maxRows/,
    ],
  ])("rejects %s", (_name, field, error) => {
    expect(() => validateBoot(featuresWith(field))).toThrow(error);
  });

  test.each([0, 5])("rejects display: checkboxes with columns %p outside 1-4", (columns) => {
    const features = featuresWith({
      options: AB,
      display: "checkboxes",
      // @cast-boundary test — simulates JS/JSON input outside the 1|2|3|4 union
      columns: columns as never,
    });
    expect(() => validateBoot(features)).toThrow(
      new RegExp(`invalid columns "${columns}" — must be 1, 2, 3, 4`),
    );
  });
});
