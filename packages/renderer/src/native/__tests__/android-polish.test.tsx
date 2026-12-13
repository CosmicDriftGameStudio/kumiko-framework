import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ListColumnSpec } from "@cosmicdrift/kumiko-types/screen";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen, within } from "../../web/__tests__/test-utils.tsx";
import type { NativeSystemControls } from "../system-controls.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { Animated, Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeButton } = await import("../button.tsx");
const { NativeField } = await import("../field.tsx");
const { NativeInput } = await import("../input.tsx");
const { CollapsingTitleContext } = await import("../collapsing-title.tsx");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { COLORS } = await import("../palette.ts");
const { SearchResults } = await import("../home-search.tsx");
const { HomeSearchPage } = await import("../home-search-page.tsx");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

const originalOs = Platform.OS;
function useAndroid(): void {
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });
}

function rgbOf(css: string): string {
  return (css.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).join(",");
}

function hexRgb(hex: string): string {
  const digits = hex.replace("#", "");
  return [0, 2, 4].map((at) => Number.parseInt(digits.slice(at, at + 2), 16)).join(",");
}

function sitsOnCard(element: HTMLElement): boolean {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    if (rgbOf(getComputedStyle(node).backgroundColor) === hexRgb(COLORS.card)) return true;
  }
  return false;
}

const LIST_TITLE = "Leases";
const listProps: DataTableProps = {
  columns: LEASE_COLUMNS,
  rows: LEASE_ROWS,
  testId: "leases",
  toolbarTitle: LIST_TITLE,
};

function ScreenList({ props }: { readonly props: DataTableProps }): ReactNode {
  return (
    <ScreenTitleContext value={LIST_TITLE}>
      <ScreenHeaderContext value={{ setSpec: () => {}, enableLargeTitle: () => {} }}>
        <CollapsingTitleContext
          value={{ scrollY: new Animated.Value(0), title: LIST_TITLE, setActive: () => {} }}
        >
          <NativeDataTable {...props} />
        </CollapsingTitleContext>
      </ScreenHeaderContext>
    </ScreenTitleContext>
  );
}

describe("an Android list page", () => {
  useAndroid();

  test("the large title stands on the page, the rows on the card", () => {
    render(<ScreenList props={listProps} />);
    expect(sitsOnCard(screen.getByTestId("large-title"))).toBe(false);
    for (const row of LEASE_ROWS) {
      expect(sitsOnCard(screen.getByTestId(`row-${row.id}`))).toBe(true);
    }
  });

  test("every row but the first carries a separator, so none is missing under the first row", () => {
    render(<ScreenList props={listProps} />);
    const [first, ...rest] = LEASE_ROWS;
    expect(within(screen.getByTestId(`row-${first?.id}`)).queryByTestId("row-rule")).toBeNull();
    for (const row of rest) {
      within(screen.getByTestId(`row-${row.id}`)).getByTestId("row-rule");
    }
  });

  test("an empty state's button is a fully rounded pill", () => {
    render(
      <ScreenList
        props={{
          ...listProps,
          rows: [],
          emptyState: <NativeButton onClick={() => {}}>Add monitor</NativeButton>,
        }}
      />,
    );
    const radius = Number.parseFloat(
      getComputedStyle(screen.getByRole("button", { name: "Add monitor" })).borderRadius,
    );
    expect(radius).toBeGreaterThanOrEqual(18);
  });
});

describe("an iOS empty state", () => {
  test("draws its button as a capsule, like the system", () => {
    render(
      <NativeDataTable
        {...listProps}
        rows={[]}
        emptyState={<NativeButton onClick={() => {}}>Add monitor</NativeButton>}
      />,
    );
    const radius = Number.parseFloat(
      getComputedStyle(screen.getByRole("button", { name: "Add monitor" })).borderRadius,
    );
    expect(radius).toBeGreaterThanOrEqual(18);
  });
});

const templateColumns: readonly ListColumnSpec[] = [
  { field: "key" },
  { field: "name", cardTitle: true },
];

function templateTarget(qualifiedName: string): Parameters<typeof SearchResults>[0]["hits"][0] {
  return {
    target: {
      entry: {
        qualifiedName,
        label: "Templates",
        screen: qualifiedName,
        icon: undefined,
        badge: undefined,
        home: false,
      },
      query: "q",
      basePayload: {},
      searchable: true,
      columns: templateColumns,
      entityName: undefined,
      creates: [],
    },
    rows: [{ id: qualifiedName, key: `app:notify:${qualifiedName}`, name: "Incident update" }],
  };
}

describe("the full-page search", () => {
  test("lists with the same menu label share one section, and a hit leads with its title column on one line", () => {
    render(
      <SearchResults
        hits={[templateTarget("a:one"), templateTarget("a:two")]}
        features={[]}
        onOpen={() => {}}
      />,
    );
    expect(screen.getAllByText("Templates")).toHaveLength(1);
    const hit = screen.getByText("Incident update · app:notify:a:one");
    expect(getComputedStyle(hit).whiteSpace).toBe("nowrap");
    screen.getByText("Incident update · app:notify:a:two");
  });

  test("a search text nothing matches says so, with the text", async () => {
    render(
      <HomeSearchPage
        open
        onClose={() => {}}
        nodes={[]}
        features={[]}
        lists={[]}
        targets={new Map()}
        hiddenQualifiedName={undefined}
        openTarget={() => {}}
      />,
    );
    await userEvent.setup().type(screen.getByRole("searchbox"), "zzz");
    await waitFor(() => screen.getByText("No results for “zzz”"));
  });
});

type PickerProps = ComponentProps<NonNullable<NativeSystemControls["DateTimePicker"]>>;

const noop = (): void => {};
const openDialog = mock(() => {});
const fakeControls = { DateTimePicker: FakePicker };

function FakePicker({ mode, openRef }: PickerProps): ReactNode {
  if (openRef !== undefined) openRef.current = openDialog;
  return <span>{`picker-${mode}`}</span>;
}

describe("Android date fields", () => {
  useAndroid();

  test("the calendar symbol opens the date dialog like a tap on the date", async () => {
    openDialog.mockClear();
    render(
      <SystemControlsContext.Provider value={fakeControls}>
        <NativeField id="due" label="Fällig">
          <NativeInput kind="date" id="due" name="due" value="2026-12-24" onChange={noop} />
        </NativeField>
      </SystemControlsContext.Provider>,
    );
    await userEvent.setup().click(screen.getByTestId("date-time-calendar"));
    expect(openDialog).toHaveBeenCalledTimes(1);
  });

  test("on an empty field the symbol picks the start value", async () => {
    const onChange = mock((_next: string | undefined) => {});
    render(
      <SystemControlsContext.Provider value={fakeControls}>
        <NativeField id="due" label="Fällig">
          <NativeInput kind="date" id="due" name="due" value="" onChange={onChange} />
        </NativeField>
      </SystemControlsContext.Provider>,
    );
    await userEvent.setup().click(screen.getByTestId("date-time-calendar"));
    const today = Temporal.Now.plainDateISO().toString();
    expect(onChange).toHaveBeenCalledWith(today);
  });

  test("a text value starts at the same inset as the box, without the system's own side padding", () => {
    render(
      <NativeField id="title" label="Titel">
        <NativeInput kind="text" id="title" name="title" value="x" onChange={noop} />
      </NativeField>,
    );
    const style = getComputedStyle(screen.getByRole("textbox", { name: "Titel" }));
    expect(style.paddingLeft).toBe("0px");
    expect(style.paddingRight).toBe("0px");
  });
});
