// NavTree: a top-level group with `collapsible: true` is a row with icon and chevron.

import { describe, expect, test } from "bun:test";
import type { FeatureSchema, NavApi } from "../../index.ts";
import { NavProvider } from "../../index.ts";
import { NavTree } from "../layout/nav-tree.tsx";
import { ShellNavStyleProvider } from "../layout/shell-style.tsx";
import { fireEvent, renderWithSidebar as render, screen } from "./test-utils.tsx";

function navWithRoute(screenId: string): NavApi {
  return {
    route: { screenId },
    navigate: () => {},
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
}

function collapseButton(label: string): HTMLButtonElement {
  const item = screen.getByText(label).closest("li");
  const button = item?.querySelector<HTMLButtonElement>("button[aria-expanded]");
  if (button === null || button === undefined) throw new Error(`no chevron for ${label}`);
  return button;
}

describe("NavTree collapsible top-level group", () => {
  function collapsibleSchema(collapsible: boolean): FeatureSchema {
    return {
      featureName: "settings",
      entities: {},
      screens: [
        { id: "company", type: "entityList", entity: "x", columns: [] },
        { id: "other", type: "entityList", entity: "x", columns: [] },
      ],
      navs: [
        {
          id: "area",
          label: "Area",
          icon: "building",
          order: 10,
          ...(collapsible && { collapsible: true as const }),
        },
        { id: "company", label: "CompanyEntry", parent: "area", screen: "company", order: 10 },
        { id: "other", label: "OtherEntry", screen: "other", order: 20 },
      ],
    } satisfies FeatureSchema;
  }

  for (const style of ["plain", "default"] as const) {
    describe(`${style} shell`, () => {
      function renderTree(route: string): ReturnType<typeof render> {
        return render(
          <ShellNavStyleProvider value={style}>
            <NavProvider value={navWithRoute(route)}>
              <NavTree schema={collapsibleSchema(true)} />
            </NavProvider>
          </ShellNavStyleProvider>,
        );
      }

      test("draws a row with icon and chevron that opens and closes", () => {
        renderTree("other");
        const toggle = collapseButton("Area");
        expect(toggle.querySelector("svg")).not.toBeNull();
        screen.getByText("CompanyEntry");
        fireEvent.click(toggle);
        expect(screen.queryByText("CompanyEntry")).toBeNull();
        fireEvent.click(collapseButton("Area"));
        screen.getByText("CompanyEntry");
      });

      test("the group holding the active route opens when the route changes into it", () => {
        const view = renderTree("other");
        fireEvent.click(collapseButton("Area"));
        expect(screen.queryByText("CompanyEntry")).toBeNull();
        view.rerender(
          <ShellNavStyleProvider value={style}>
            <NavProvider value={navWithRoute("company")}>
              <NavTree schema={collapsibleSchema(true)} />
            </NavProvider>
          </ShellNavStyleProvider>,
        );
        screen.getByText("CompanyEntry");
      });

      test("the search shows a match inside a closed group", () => {
        renderTree("other");
        fireEvent.click(collapseButton("Area"));
        fireEvent.change(screen.getByRole("textbox"), { target: { value: "CompanyEntry" } });
        screen.getByText("CompanyEntry");
      });
    });
  }

  test("without the option the group stays a static heading", () => {
    render(<NavTree schema={collapsibleSchema(false)} />);
    expect(screen.getByText("Area").closest("button")).toBeNull();
    screen.getByText("CompanyEntry");
  });
});
