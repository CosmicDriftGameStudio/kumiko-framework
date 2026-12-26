import { describe, expect, test } from "bun:test";
import { createElement, isValidElement } from "react";
import type { DataTableProps } from "../../primitives.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { ToolbarActionView } = await import("../../components/render-list-toolbar-action.tsx");
const { createButtonSpec, splitCreateAction } = await import("../list-header.tsx");
const { listHeaderButtonsOf } = await import("../list-header-menus.ts");

type ToolbarAction = Parameters<typeof ToolbarActionView>[0]["action"];

function toolbarActionNode(action: Omit<ToolbarAction, "label" | "onTrigger">) {
  const stub = (): null => null;
  return createElement(ToolbarActionView, {
    action: { label: action.id, onTrigger: () => {}, ...action },
    Button: stub,
    Dialog: stub,
    Banner: stub,
  });
}

describe("splitCreateAction", () => {
  test("an action with a create intent or a plus icon is lifted out of the toolbar", () => {
    const byIntent = splitCreateAction(toolbarActionNode({ id: "new-order" }));
    expect(byIntent.create?.label).toBe("new-order");
    expect(byIntent.rest).toStrictEqual([]);

    const byIcon = splitCreateAction(toolbarActionNode({ id: "enroll", icon: "plus" }));
    expect(byIcon.create?.label).toBe("enroll");
  });

  test("a primary action that creates nothing is lifted too, without a plus", () => {
    const { create, rest } = splitCreateAction(
      toolbarActionNode({ id: "export", style: "primary" }),
    );
    expect(create?.label).toBe("export");
    expect(create?.plus).toBe(false);
    expect(rest).toStrictEqual([]);
  });

  test("an action that asks for confirmation stays in the toolbar", () => {
    const { create, rest } = splitCreateAction(
      toolbarActionNode({ id: "purge", style: "primary", confirm: "Sure?" }),
    );
    expect(create).toBeUndefined();
    expect(rest).toHaveLength(1);
    expect(isValidElement<{ readonly action: { readonly id: string } }>(rest[0])).toBe(true);
  });
});

describe("createButtonSpec", () => {
  test("a disabled create action gives a disabled header button", () => {
    const spec = createButtonSpec({ label: "New", run: () => {}, disabled: true }, () => {});
    expect(spec.disabled).toBe(true);
  });

  test("the create button does not ask for a popover", () => {
    const spec = createButtonSpec({ label: "New", run: () => {}, disabled: false }, () => {});
    expect(spec.opensPopover).toBeUndefined();
  });
});

describe("listHeaderButtonsOf", () => {
  const typeFacet = {
    field: "type",
    label: "Type",
    options: [{ value: "flat", label: "Flat" }],
  };
  const buttons = (overrides: Partial<DataTableProps>, foldsFilter = false) =>
    listHeaderButtonsOf({
      foldsFilter,
      props: {
        columns: [],
        rows: [],
        filterFacets: [typeFacet],
        onFilterChange: () => {},
        ...overrides,
      },
      menuActions: [],
      t: (key) => key,
      reportFailure: () => {},
      sfSymbolFor: undefined,
      startSelect: undefined,
      openFilterSheet: () => {},
    });
  const filterButton = (overrides: Partial<DataTableProps>) =>
    buttons(overrides).find(({ key }) => key === "filter");

  test("a filter button that opens the sheet asks for a popover", () => {
    const button = filterButton({
      rangeFacets: [{ field: "price", label: "Price", min: "", max: "" }],
      onRangeChange: () => {},
    });
    expect(button?.menu).toBeUndefined();
    expect(button?.opensPopover).toBe(true);
  });

  test("a filter button with a system menu does not", () => {
    const button = filterButton({});
    expect(button?.menu).toHaveLength(1);
    expect(button?.opensPopover).toBeUndefined();
  });

  test("a list too short to filter has no filter button", () => {
    expect(
      listHeaderButtonsOf({
        foldsFilter: false,
        withoutFilter: true,
        props: {
          columns: [],
          rows: [],
          filterFacets: [typeFacet],
          onFilterChange: () => {},
        },
        menuActions: [],
        t: (key) => key,
        reportFailure: () => {},
        sfSymbolFor: undefined,
        startSelect: undefined,
        openFilterSheet: () => {},
      }),
    ).toEqual([]);
  });

  test("a folded filter sits in the more menu until it is in use", () => {
    const [more, ...others] = buttons({}, true);
    expect(others).toEqual([]);
    expect(more?.key).toBe("more");
    expect(more?.menu?.map(({ label }) => label)).toEqual(["Flat"]);

    expect(buttons({ filterValues: { type: ["flat"] } }, true).map(({ key }) => key)).toEqual([
      "filter",
    ]);
  });
});
