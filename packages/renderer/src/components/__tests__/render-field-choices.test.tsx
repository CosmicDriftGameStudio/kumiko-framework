// Choosing several options: the checkbox grid, and options a query takes out of the choice.

import { describe, expect, test } from "bun:test";
import { waitFor } from "@testing-library/react";
import { createMockDispatcher } from "../../testing.ts";
import {
  filterUnavailableOptions,
  mergeOptionAvailability,
  type SelectOptionEntry,
} from "../availability-options-select.tsx";
import { fieldCellWidth } from "../grid-cell-for-field.tsx";
import { type FieldOverrides, isInputOf, showField, viewField } from "./_render-field-stage.tsx";

type Shown = ReturnType<typeof showField>;

const newestCheckbox = ({ inputs }: Shown, id: string) =>
  inputs.filter((input) => isInputOf(input, "boolean")).findLast((input) => input.id === id);

function toggle(shown: Shown, id: string, isChecked: boolean): void {
  const checkbox = newestCheckbox(shown, id);
  if (checkbox === undefined) throw new Error(`no checkbox ${id}`);
  checkbox.onChange(isChecked);
}

describe('multiSelect with display "checkboxes"', () => {
  const showLanguages = (overrides: FieldOverrides = {}) =>
    showField(
      viewField({
        field: "languages",
        type: "multiSelect",
        value: [],
        options: ["en", "de", "es"],
        optionLabels: { en: "English", de: "German", es: "Spanish" },
        display: "checkboxes",
        ...overrides,
      }),
    );

  test("one checkbox per option in a grid named by the field label, without a row limit", () => {
    const { inputs, grids } = showLanguages();
    expect(inputs.map((input) => input.kind)).toEqual(["boolean", "boolean", "boolean"]);
    expect(grids.at(-1)?.ariaLabelledBy).toBe("kumiko-edit-languages-label");
    expect(grids.at(-1)?.maxRows).toBeUndefined();
  });

  test("without display it stays a combobox", () => {
    const { inputs } = showLanguages({ display: undefined });
    expect(inputs.map((input) => input.kind)).toEqual(["combobox"]);
  });

  test.each([
    ["ticking a box adds it in options order", ["en"], true, ["en", "de"]],
    ["unticking drops only that value", ["en", "de", "es"], false, ["en", "es"]],
  ])("%s", (_name, value, isChecked, expected) => {
    const shown = showLanguages({ value });
    toggle(shown, "kumiko-edit-languages-de", isChecked);
    expect(shown.changes).toEqual([expected]);
  });

  const manyLanguages = ["en", "de", "es", "fr", "it", "nl", "pt"];

  test.each([
    ["Select all", [], manyLanguages],
    ["Deselect all", manyLanguages, []],
  ])("the toggle reads %s", (label, value, expected) => {
    const { buttons, changes } = showLanguages({ value, options: manyLanguages });
    expect(buttons.at(-1)?.children).toBe(label);
    buttons.at(-1)?.onClick?.();
    expect(changes).toEqual([expected]);
  });

  test("a short list gets no toggle", () => {
    const { inputs, buttons } = showLanguages({ options: manyLanguages.slice(0, 6) });
    expect(inputs).toHaveLength(6);
    expect(buttons).toEqual([]);
  });

  test("readOnly disables every checkbox and the toggle", () => {
    const { inputs, buttons } = showLanguages({ readOnly: true, options: manyLanguages });
    expect(inputs.map((input) => input.disabled)).toStrictEqual(manyLanguages.map(() => true));
    expect(buttons.at(-1)?.disabled).toBe(true);
  });

  test("columns and maxRows reach the grid", () => {
    const { grids } = showLanguages({ columns: 2, maxRows: 3 });
    expect(grids.at(-1)).toMatchObject({ columns: 2, maxRows: 3 });
  });
});

// An admin must not be able to "remove" a role the write path would keep anyway.
describe("a held value the availability query disables stays visible and pinned", () => {
  const AVAILABILITY_QUERY = "tenant:query:member-role-availability";
  const rows = [
    { value: "TenantAdmin", disabled: true },
    { value: "SystemAdmin", disabled: true },
  ];

  const showRoles = (overrides: FieldOverrides) =>
    showField(
      viewField({
        field: "roles",
        type: "multiSelect",
        value: ["TenantAdmin"],
        options: ["User", "TenantAdmin", "SystemAdmin"],
        selectOptionsAvailabilityQuery: { query: AVAILABILITY_QUERY, payload: {} },
        ...overrides,
      }),
      {
        dispatcher: createMockDispatcher({
          query: (type) => ({
            isSuccess: true,
            data: { rows: type === AVAILABILITY_QUERY ? rows : [] },
          }),
        }),
      },
    );

  // Every pass appends its inputs and starts with the first option.
  const currentCheckboxes = ({ inputs }: Shown) => {
    const boxes = inputs.filter((input) => isInputOf(input, "boolean"));
    return boxes.slice(boxes.findLastIndex((box) => box.id === "kumiko-edit-roles-User"));
  };

  test("as checkboxes: held one disabled, unavailable one gone, toggling keeps the held", async () => {
    const shown = showRoles({ display: "checkboxes" });
    await waitFor(() =>
      expect(currentCheckboxes(shown).map(({ id, disabled }) => [id, disabled ?? false])).toEqual([
        ["kumiko-edit-roles-User", false],
        ["kumiko-edit-roles-TenantAdmin", true],
      ]),
    );
    toggle(shown, "kumiko-edit-roles-User", true);
    expect(shown.changes).toEqual([["User", "TenantAdmin"]]);
  });

  test("as a combobox: a removed held value is merged back in", async () => {
    const shown = showRoles({});
    await waitFor(() => expect(shown.inputOf("combobox").options).toHaveLength(2));
    const combobox = shown.inputOf("combobox");
    if (combobox.multiple !== true) throw new Error("expected a multiple combobox");
    combobox.onChange(["User"]);
    expect(shown.changes).toEqual([["User", "TenantAdmin"]]);
  });
});

describe("availability rows", () => {
  const free = { value: "free", label: "Free" };
  const pro = { value: "pro", label: "Pro" };
  const max = { value: "max", label: "Max" };
  const options = [free, pro, max];
  const proFromStarter = { value: "pro", disabled: true, hint: "ab Starter" };
  const malformed = [
    { value: "ghost", disabled: true, hint: "nope" },
    { disabled: true },
    null,
    "pro",
    { value: "pro", disabled: "yes" },
  ];

  test.each<[string, readonly unknown[], string, SelectOptionEntry[]]>([
    [
      "disabled and hint land on the matching option",
      [proFromStarter, { value: "max" }],
      "free",
      [free, { ...pro, description: "ab Starter", disabled: true }, max],
    ],
    [
      "the stored value is never disabled but keeps its hint",
      [proFromStarter],
      "pro",
      [free, { ...pro, description: "ab Starter" }, max],
    ],
    [
      "unknown and malformed rows are ignored",
      [...malformed, { value: "max", hint: 3 }],
      "",
      options,
    ],
    ["no rows leave every option choosable", [], "free", options],
  ])("merge: %s", (_name, rows, stored, merged) => {
    expect(mergeOptionAvailability(options, rows, stored)).toEqual(merged);
  });

  test.each<[string, readonly unknown[], string[], SelectOptionEntry[]]>([
    [
      "disabled options are dropped",
      [proFromStarter, { value: "max", disabled: false }],
      [],
      [free, max],
    ],
    [
      "a value held at mount stays listed but disabled",
      [{ value: "pro", disabled: true }],
      ["pro"],
      [free, { ...pro, disabled: true }, max],
    ],
    ["unknown and malformed rows are ignored", malformed, [], options],
    ["no rows leave every option", [], [], options],
  ])("filter: %s", (_name, rows, held, filtered) => {
    expect(filterUnavailableOptions(options, rows, new Set(held))).toEqual(filtered);
  });
});

test.each([
  ["boolean", undefined, "toggle"],
  ["number", undefined, "number"],
  ["select", undefined, "select"],
  ["multiSelect", undefined, "select"],
  ["multiSelect", "checkboxes", "full"],
] as const)("a %s field (display %s) takes the %s width", (type, display, width) => {
  expect(fieldCellWidth(viewField({ type, display }))).toBe(width);
});

test("a date field with quick choices takes the full width", () => {
  const quickChoices = [{ label: "Tomorrow", addDays: 1 }];
  expect(fieldCellWidth({ ...viewField({ type: "date" }), quickChoices })).toBe("full");
});
