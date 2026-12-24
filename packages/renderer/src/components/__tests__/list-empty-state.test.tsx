// The empty state of a list: its texts, tip and create button, and "Show all" when default filters
// hide the rows. "Show all" must turn the defaults off; the reset of the filter bar goes back to
// them, so wiring that to the empty state leaves the button dead.

import { describe, expect, mock, test } from "bun:test";
import { createEntity, createTextField } from "@cosmicdrift/kumiko-framework/engine";
import { fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { NavProvider } from "../../app/nav.tsx";
import { projectionFilterStateProps } from "../../app/projection-list-render-props.ts";
import { useListUrlState } from "../../hooks/use-list-url-state.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { type CorePrimitives, PrimitivesProvider } from "../../primitives.tsx";
import { createStubNav, createStubPrimitives } from "../../testing.ts";
import { RenderList } from "../render-list.tsx";
import { composeEmptyState } from "../render-list-toolbar.tsx";

const TestButton: CorePrimitives["Button"] = ({ children, onClick, testId }) => (
  <button type="button" data-testid={testId} onClick={() => void onClick?.()}>
    {children}
  </button>
);
const primitives = createStubPrimitives({
  Button: TestButton,
  Text: ({ children }) => <span>{children}</span>,
  Banner: ({ children, icon, testId }) => (
    <div data-testid={testId} data-icon={icon}>
      {children}
    </div>
  ),
  DataTable: ({ rows, emptyState }) =>
    rows.length === 0 ? emptyState : rows.map((row) => <p key={row.id}>{`row ${row.id}`}</p>),
});

const show = (children: ReactNode) =>
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <PrimitivesProvider value={primitives}>{children}</PrimitivesProvider>
    </LocaleProvider>,
  );

const defaultFilters = { status: ["open"] };
const facet = { field: "status", label: "Status", options: [{ value: "open", label: "Open" }] };

const OrderList = (
  props: Pick<ComponentProps<typeof RenderList>, "rows" | "onShowAll" | "onFilterReset">,
) => (
  <RenderList
    screen={{ id: "order-list", type: "entityList", entity: "order", columns: ["status"] }}
    entity={createEntity({
      name: "order",
      fields: { status: createTextField({ personal: "ref" }) },
    })}
    featureName="orders"
    defaultFilterActive
    {...props}
  />
);

/** Filters its rows by the URL like a projection list does, narrowed to open ones by default. */
function FilteredOrders({ statuses }: { readonly statuses: readonly string[] }) {
  const urlState = useListUrlState("orders", defaultFilters);
  const wired = projectionFilterStateProps([facet], [], urlState, undefined, defaultFilters);
  const selected = urlState.filters["status"] ?? [];
  const visible = statuses.filter((status) => selected.length === 0 || selected.includes(status));
  const rows = visible.map((status) => ({ id: status, values: { status } }));
  return (
    <>
      <TestButton onClick={wired.onFilterReset} testId="filter-reset">
        Reset
      </TestButton>
      <OrderList rows={rows} {...wired} />
    </>
  );
}

function WithUrl({ children }: { readonly children: ReactNode }) {
  const [params, setParams] = useState<Record<string, string>>({});
  const nav = createStubNav({
    searchParams: params,
    setSearchParams: (updates) =>
      setParams((previous) => {
        const merged = Object.entries({ ...previous, ...updates });
        return Object.fromEntries(merged.flatMap(([key, value]) => (value ? [[key, value]] : [])));
      }),
  });
  return <NavProvider value={nav}>{children}</NavProvider>;
}

describe("texts, tip and create button", () => {
  const showEmpty = (model: Partial<Parameters<typeof composeEmptyState>[0]>) =>
    show(
      composeEmptyState({
        Text: primitives.Text,
        Button: primitives.Button,
        emptyState: undefined,
        onCreate: undefined,
        emptyContent: undefined,
        narrowed: false,
        namedFilterEmpty: undefined,
        defaultFilterActive: false,
        onShowAll: undefined,
        translate: (key) => key,
        createInPageHeader: false,
        effectiveCreateLabel: "New",
        createIcon: "plus",
        ...model,
      }),
    );
  const tip = "Import a file to start";

  test.each([
    ["a tip is a hint box without an icon", { tip }, tip, null],
    ["an icon leads the tip", { tip, icon: "upload" as const }, tip, "upload"],
    ["an icon without a tip adds nothing", { icon: "upload" as const }, undefined, undefined],
    // An icon here would read as "done".
    ["a bare title draws no icon", {}, undefined, undefined],
  ])("%s", (_name, extra, expectedTip = "", icon) => {
    showEmpty({ emptyContent: { title: "Nothing yet", ...extra } });
    expect(document.body.textContent).toBe(`Nothing yet${expectedTip}`);
    const box = screen.queryByTestId("render-list-empty-tip");
    expect(box?.getAttribute("data-icon")).toBe(icon);
    expect(document.body.querySelectorAll("svg, [data-icon]")).toHaveLength(icon ? 1 : 0);
  });

  test.each([
    ["is shown by default", undefined, "New"],
    ["is left out when the toolbar offers it, the texts stay", true, ""],
  ])("the create button %s", (_name, createInToolbar, button) => {
    const emptyContent = { title: "No units", description: "Create the first." };
    showEmpty({ onCreate: () => {}, emptyContent, createInToolbar });
    expect(document.body.textContent).toBe(`No unitsCreate the first.${button}`);
    expect(screen.queryAllByTestId("render-list-empty-create")).toHaveLength(button ? 1 : 0);
  });
});

describe("Show all", () => {
  test("calls onShowAll and not the reset of the filter bar", () => {
    const onShowAll = mock();
    const onFilterReset = mock();
    show(<OrderList rows={[]} onShowAll={onShowAll} onFilterReset={onFilterReset} />);
    fireEvent.click(screen.getByTestId("render-list-empty-show-all"));
    expect(onShowAll).toHaveBeenCalledTimes(1);
    expect(onFilterReset).not.toHaveBeenCalled();
  });

  test("lists the rows the defaults hid", () => {
    show(
      <WithUrl>
        <FilteredOrders statuses={["closed"]} />
      </WithUrl>,
    );
    expect(screen.queryByText("row closed")).toBeNull();
    fireEvent.click(screen.getByTestId("render-list-empty-show-all"));
    screen.getByText("row closed");
  });

  test("the reset of the filter bar still returns to the defaults", () => {
    show(
      <WithUrl>
        <FilteredOrders statuses={["open", "closed"]} />
      </WithUrl>,
    );
    fireEvent.click(screen.getByTestId("filter-reset"));
    screen.getByText("row open");
    expect(screen.queryByText("row closed")).toBeNull();
  });
});
