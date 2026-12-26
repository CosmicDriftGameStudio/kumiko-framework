import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ComponentProps, ContextType, ReactNode } from "react";
import type { DataTableFacet } from "../../data-table-facet-types.ts";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { Animated, Platform } = await import("react-native");
const { ArrangeProvider } = await import("../../app/arrange-context.tsx");
const { NativeDataTable } = await import("../data-table.tsx");
const { Row } = await import("../home-parts.tsx");
const { CollapsingTitleContext } = await import("../collapsing-title.tsx");
const { NativeButton } = await import("../button.tsx");
const { NativeDialog } = await import("../dialog.tsx");
const { NativeBanner } = await import("../banner.tsx");
const { ToolbarActionView } = await import("../../components/render-list-toolbar-action.tsx");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { InsetListContext } = await import("../detail-section-context.ts");
const { COLORS } = await import("../palette.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

type HeaderSpec = Parameters<NonNullable<ContextType<typeof ScreenHeaderContext>>["setSpec"]>[0];

afterEach(cleanup);

const originalOs = Platform.OS;
function useOs(os: "android" | "ios"): void {
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: os, configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });
}

const CHEVRON = "›";
const LIST_TITLE = "Leases";

const openableList: DataTableProps = {
  columns: LEASE_COLUMNS,
  rows: LEASE_ROWS,
  testId: "leases",
  toolbarTitle: LIST_TITLE,
  onRowClick: () => {},
};

const CHIP_FACET: DataTableFacet = {
  field: "filter",
  label: "View",
  options: [],
  chips: [
    { id: "all", label: "All", values: [], count: 6 },
    { id: "open", label: "Open", values: ["open"], count: 3 },
  ],
  showCounts: false,
};

function ScreenList({ props }: { readonly props: DataTableProps }): ReactNode {
  return (
    <InsetListContext value>
      <ScreenTitleContext value={LIST_TITLE}>
        <ScreenHeaderContext value={{ setSpec: () => {}, enableLargeTitle: () => {} }}>
          <CollapsingTitleContext
            value={{ scrollY: new Animated.Value(0), title: LIST_TITLE, setActive: () => {} }}
          >
            <NativeDataTable {...props} />
          </CollapsingTitleContext>
        </ScreenHeaderContext>
      </ScreenTitleContext>
    </InsetListContext>
  );
}

function hexRgb(hex: string): string {
  const digits = hex.replace("#", "");
  return [0, 2, 4].map((at) => Number.parseInt(digits.slice(at, at + 2), 16)).join(",");
}

function rgbOf(css: string): string {
  return (css.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).join(",");
}

function sitsOnCard(element: HTMLElement): boolean {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    if (rgbOf(getComputedStyle(node).backgroundColor) === hexRgb(COLORS.card)) return true;
  }
  return false;
}

const createAction = (
  <ToolbarActionView
    action={{ id: "create", label: "New lease", style: "primary", onTrigger: () => {} }}
    Button={NativeButton}
    Dialog={NativeDialog}
    Banner={NativeBanner}
  />
);

/** The list as a screen of its own; returns what it puts into the navigation bar. */
function renderListWithCreate(arrange?: ComponentProps<typeof ArrangeProvider>["api"]) {
  const specs: HeaderSpec[] = [];
  render(
    <InsetListContext value>
      <ScreenTitleContext value={LIST_TITLE}>
        <ScreenHeaderContext
          value={{ setSpec: (spec) => specs.push(spec), enableLargeTitle: () => {} }}
        >
          <CollapsingTitleContext
            value={{ scrollY: new Animated.Value(0), title: LIST_TITLE, setActive: () => {} }}
          >
            <ArrangeProvider api={arrange}>
              <NativeDataTable {...openableList} toolbarEnd={createAction} />
            </ArrangeProvider>
          </CollapsingTitleContext>
        </ScreenHeaderContext>
      </ScreenTitleContext>
    </InsetListContext>,
  );
  return specs;
}

describe("on Android", () => {
  useOs("android");

  test("an openable list row has no chevron", () => {
    render(<ScreenList props={openableList} />);
    screen.getByTestId("row-l1");
    expect(screen.queryByText(CHEVRON)).toBeNull();
  });

  test("a home navigation row has no chevron but keeps its trailing figure", () => {
    render(<Row label="Leases" testID="home-row" ruled={false} onPress={() => {}} trailing="12" />);
    screen.getByText("Leases");
    screen.getByText("12");
    expect(screen.queryByText(CHEVRON)).toBeNull();
  });

  test("the date at the end of a row keeps 16 dp from the card edge", () => {
    const oldDay = new Intl.DateTimeFormat(undefined, { dateStyle: "short" }).format(
      Date.parse("2020-01-05T10:00:00Z"),
    );
    render(
      <ScreenList
        props={{
          ...openableList,
          columns: [
            { field: "tenant", label: "Mieter", type: "text", sortable: false },
            { field: "at", label: "Zeit", type: "timestamp", sortable: false, cardTime: true },
          ],
          rows: [{ id: "a", values: { id: "a", tenant: "Anna", at: "2020-01-05T10:00:00Z" } }],
        }}
      />,
    );
    const body = screen.getByText(oldDay).parentElement?.parentElement;
    expect(getComputedStyle(body as HTMLElement).paddingRight).toBe("16px");
  });

  test("filter chips stand on the page background, the selected one tonal with a check", () => {
    render(
      <ScreenList
        props={{
          ...openableList,
          toolbarTitle: undefined,
          filterFacets: [CHIP_FACET],
          filterValues: { filter: ["open"] },
        }}
      />,
    );
    const open = screen.getByTestId("list-filter-chip-filter-open");
    expect(sitsOnCard(open)).toBe(false);
    expect(rgbOf(getComputedStyle(open).backgroundColor)).toBe(hexRgb(COLORS.secondaryContainer));
    expect(open.textContent).toContain("✓");
    expect(screen.getByTestId("list-filter-chip-filter-all").textContent).not.toContain("✓");
  });

  test("an empty list shows its text on the page, centred, light and in the variant colour", () => {
    render(<ScreenList props={{ ...openableList, rows: [] }} />);
    const text = screen.getByText("No entries.");
    expect(sitsOnCard(text)).toBe(false);
    const style = getComputedStyle(text);
    expect(style.fontWeight).toBe("400");
    expect(style.textAlign).toBe("center");
    expect(rgbOf(style.color)).toBe(hexRgb(COLORS.mutedForeground));
  });

  test("an empty list leaves its create action to the floating button instead of repeating it", () => {
    render(
      <ScreenList
        props={{
          ...openableList,
          rows: [],
          toolbarEnd: createAction,
        }}
      />,
    );
    expect(screen.queryByTestId("list-empty-create")).toBeNull();
    expect(screen.getAllByText("New lease")).toHaveLength(1);
    expect(screen.getByTestId("fab").textContent).toContain("New lease");
  });

  test("two create actions are a choice behind the floating button", () => {
    const opened: string[] = [];
    const create = (id: string, label: string) => (
      <ToolbarActionView
        key={id}
        action={{ id, label, icon: "plus", onTrigger: () => void opened.push(id) }}
        Button={NativeButton}
        Dialog={NativeDialog}
        Banner={NativeBanner}
      />
    );
    render(
      <ScreenList
        props={{
          ...openableList,
          toolbarEnd: [create("new-group", "New group"), create("new-lease", "New lease")],
        }}
      />,
    );
    expect(screen.getByTestId("fab").textContent).toContain("Create new");
    expect(screen.queryByText("New lease")).toBeNull();
    fireEvent.click(screen.getByTestId("fab"));
    screen.getByText("New group");
    fireEvent.click(screen.getByText("New lease"));
    expect(opened).toEqual(["new-lease"]);
  });

  test("a main action that creates nothing floats by its name, without a plus", () => {
    render(
      <ScreenList
        props={{
          ...openableList,
          toolbarEnd: (
            <ToolbarActionView
              action={{
                id: "close",
                label: "Close period",
                style: "primary",
                onTrigger: () => {},
              }}
              Button={NativeButton}
              Dialog={NativeDialog}
              Banner={NativeBanner}
            />
          ),
        }}
      />,
    );
    const fab = screen.getByTestId("fab");
    expect(fab.textContent).toBe("Close period");
    expect(fab.querySelector("svg")).toBeNull();
  });

  test("a list arranged by hand names its create action on the floating button, none in the bar", () => {
    const specs = renderListWithCreate({ hint: undefined, move: async () => true });
    expect(specs.at(-1)?.buttons?.find((button) => button.key === "create")).toBeUndefined();
    expect(screen.getByTestId("fab").textContent).toContain("New lease");
  });

  test("an empty grouped list also leaves its text off the card", () => {
    render(
      <ScreenList
        props={{
          ...openableList,
          rows: [],
          serverGroups: {
            field: "status",
            groups: [],
            totalCount: 0,
            onToggle: () => {},
            onLoadMore: () => {},
            onHeaderVisible: () => {},
          },
        }}
      />,
    );
    expect(sitsOnCard(screen.getByText("No entries."))).toBe(false);
  });
});

describe("on iOS", () => {
  useOs("ios");

  test("an openable list row and a home navigation row keep their chevron", () => {
    render(
      <>
        <NativeDataTable {...openableList} />
        <Row label="Leases" testID="home-row" ruled={false} onPress={() => {}} />
      </>,
    );
    expect(screen.getAllByText(CHEVRON).length).toBe(LEASE_ROWS.length + 1);
  });

  test("a list with a create action offers it once, in the navigation bar, with no floating button", () => {
    const specs = renderListWithCreate();
    const createButtons = specs.at(-1)?.buttons?.filter((button) => button.key === "create");
    expect(createButtons?.map((button) => button.label)).toEqual(["New lease"]);
    expect(screen.queryByTestId("fab")).toBeNull();
  });
});
