// A type without a widget shows a banner with its value. A text input there would turn an object
// into "[object Object]", and saving would overwrite the real data.

import { describe, expect, test } from "bun:test";
import { type FieldOverrides, showField, viewField } from "./_render-field-stage.tsx";

const NOT_EDITABLE = "This field type can't be edited here yet.";

test.each<[string, FieldOverrides]>([
  ["embedded without embeddedListCells", { type: "embedded", value: { note: "x" } }],
  ["jsonb", { type: "jsonb", value: { a: 1 } }],
])("%s shows its value in an info banner instead of a text input", (_name, field) => {
  const { inputs, banners, jsonViews, container } = showField(viewField(field));
  expect(inputs).toEqual([]);
  // The label of the surrounding Field points at this id.
  expect(banners.at(-1)).toMatchObject({ variant: "info", id: "kumiko-edit-title" });
  expect(container.textContent).toBe(NOT_EDITABLE);
  expect(jsonViews.at(-1)?.value).toBe(field.value);
});

test("without a value the banner shows only the hint", () => {
  const { banners, jsonViews, container } = showField(viewField({ type: "jsonb", value: null }));
  expect(banners).toHaveLength(1);
  expect(container.textContent).toBe(NOT_EDITABLE);
  expect(jsonViews).toEqual([]);
});

describe("types with a widget show no banner", () => {
  test.each(["files", "images"])("%s", (type) => {
    expect(showField(viewField({ type, value: [] })).banners).toEqual([]);
  });

  const options = [
    { value: "a", label: "a" },
    { value: "b", label: "b" },
  ];
  test.each<[string, FieldOverrides, object]>([
    ["text", { value: "hallo" }, { kind: "text" }],
    [
      "multiSelect",
      { type: "multiSelect", value: ["a"], options: ["a", "b"] },
      { kind: "combobox", multiple: true, value: ["a"], options },
    ],
    ["decimal", { type: "decimal", value: 12.5 }, { kind: "number", value: 12.5 }],
    ["bigInt", { type: "bigInt", value: 42 }, { kind: "number", value: 42 }],
    ["tz", { type: "tz", value: "Europe/Berlin" }, { kind: "tz", value: "Europe/Berlin" }],
    ["longText without multiline", { type: "longText", value: "Notiz" }, { kind: "textarea" }],
  ])("%s", (_name, field, input) => {
    const shown = showField(viewField(field));
    expect(shown.banners).toEqual([]);
    expect(shown.input()).toMatchObject(input);
  });
});
