import { afterEach, describe, expect, jest, mock, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import type {
  DataTableServerGroup,
  DataTableServerGroups,
} from "../../data-table-aggregate-types.ts";
import type { ListColumnViewModel } from "../../headless/index.ts";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen, within } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { NativeToastHost } = await import("../toast.tsx");

afterEach(cleanup);

const { COLORS } = await import("../palette.ts");

function SymbolName({ name }: { readonly name: string }): ReactNode {
  return <span data-testid={`symbol-${name}`} />;
}

function rgbOf(css: string): string {
  return (css.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).join(",");
}

function sitsOnCard(element: HTMLElement): boolean {
  const card = [0, 2, 4]
    .map((at) => Number.parseInt(COLORS.card.replace("#", "").slice(at, at + 2), 16))
    .join(",");
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    if (rgbOf(getComputedStyle(node).backgroundColor) === card) return true;
  }
  return false;
}

function renderedOrder(): string[] {
  return [...document.querySelectorAll("[data-testid]")]
    .map((element) => element.getAttribute("data-testid") ?? "")
    .filter((id) => /^(list-section-[a-z]+|row-l\d)$/.test(id));
}

const baseProps: DataTableProps = {
  columns: LEASE_COLUMNS,
  rows: LEASE_ROWS,
  testId: "leases",
};

function group(
  key: string,
  rowCount: number,
  extra: Partial<DataTableServerGroup>,
): DataTableServerGroup {
  return {
    key,
    value: key,
    count: rowCount,
    measures: [],
    collapsed: false,
    rowCount,
    hasMore: false,
    loading: false,
    ...extra,
  };
}

function owner(groups: readonly DataTableServerGroup[]): DataTableServerGroups {
  return {
    field: "status",
    groups,
    totalCount: groups.reduce((sum, entry) => sum + entry.count, 0),
    onToggle: mock((_key: string) => {}),
    onLoadMore: mock((_key: string) => {}),
    onHeaderVisible: mock((_key: string) => {}),
  };
}

// LEASE_ROWS arrive in group order: l1-l2 active, l3 notice-given, l4-l6 ended.
function groupedProps(serverGroups: DataTableServerGroups): DataTableProps {
  return { ...baseProps, serverGroups };
}

describe("a grouped native list", () => {
  test("each heading stands above exactly the rows its group owns", () => {
    render(
      <NativeDataTable
        {...groupedProps(
          owner([
            group("active", 2, { label: "Laufend" }),
            group("notice", 1, { label: "Gekündigt" }),
            group("ended", 1, { label: "Beendet" }),
          ]),
        )}
        rows={LEASE_ROWS.slice(0, 4)}
      />,
    );
    // The list renders only a window of items, so the fixture stays below it.
    expect(renderedOrder()).toEqual([
      "list-section-active",
      "row-l1",
      "row-l2",
      "list-section-notice",
      "row-l3",
      "list-section-ended",
      "row-l4",
    ]);
  });

  test("a collapsed group shows its heading but none of its rows, and a tap on the heading asks to toggle it", async () => {
    const groups = owner([
      group("active", 2, { label: "Laufend", collapsed: true }),
      group("rest", 4, { label: "Übrige" }),
    ]);
    render(<NativeDataTable {...groupedProps(groups)} />);
    expect(screen.queryByTestId("row-l1")).toBeNull();
    expect(screen.queryByTestId("row-l2")).toBeNull();
    screen.getByTestId("row-l3");
    await userEvent.setup().click(screen.getByTestId("list-section-active"));
    expect(groups.onToggle).toHaveBeenCalledWith("active");
  });

  test("the heading shows whether its group is folded", () => {
    const groups = owner([
      group("active", 2, { label: "Laufend", collapsed: true }),
      group("rest", 4, { label: "Übrige" }),
    ]);
    render(
      <SystemControlsContext value={{ Symbol: SymbolName }}>
        <NativeDataTable {...groupedProps(groups)} />
      </SystemControlsContext>,
    );
    const symbolIn = (key: string) =>
      screen
        .getByTestId(`list-section-${key}`)
        .querySelector("[data-testid^=symbol-]")
        ?.getAttribute("data-testid");
    expect(symbolIn("active")).toBe("symbol-chevron-right");
    expect(symbolIn("rest")).toBe("symbol-chevron-down");
  });

  test("a heading that appears reports itself so its rows get loaded", () => {
    const groups = owner([group("active", 0, { label: "Laufend" })]);
    render(<NativeDataTable {...baseProps} rows={[]} serverGroups={groups} />);
    expect(groups.onHeaderVisible).toHaveBeenCalledWith("active");
  });

  test("a heading that stays on screen reports again after a filter change", () => {
    const before = owner([group("active", 0, { label: "Laufend" })]);
    const after = owner([group("active", 0, { label: "Laufend" })]);
    const { rerender } = render(<NativeDataTable {...baseProps} rows={[]} serverGroups={before} />);
    rerender(<NativeDataTable {...baseProps} rows={[]} serverGroups={after} />);
    expect(after.onHeaderVisible).toHaveBeenCalledWith("active");
  });

  test("a group with more rows on the server offers to load them", async () => {
    const groups = owner([
      group("active", 2, { label: "Laufend", count: 9, hasMore: true }),
      group("rest", 4, { label: "Übrige" }),
    ]);
    render(<NativeDataTable {...groupedProps(groups)} />);
    expect(screen.queryByTestId("list-section-rest-more")).toBeNull();
    await userEvent.setup().click(screen.getByTestId("list-section-active-more"));
    expect(groups.onLoadMore).toHaveBeenCalledWith("active");
  });

  test("a collapsed group offers no load-more under its heading", () => {
    render(
      <NativeDataTable
        {...groupedProps(
          owner([
            group("active", 2, { label: "Laufend", count: 9, hasMore: true, collapsed: true }),
            group("rest", 4, { label: "Übrige" }),
          ]),
        )}
      />,
    );
    expect(screen.queryByTestId("list-section-active-more")).toBeNull();
  });

  test("a group without a label is named through its column, an empty one says it is empty", () => {
    render(
      <NativeDataTable
        {...groupedProps(
          owner([group("a", 2, { value: "active" }), group("b", 4, { value: null })]),
        )}
      />,
    );
    within(screen.getByTestId("list-section-a")).getByText("Laufend");
    within(screen.getByTestId("list-section-b")).getByText("(empty)");
  });

  test("a boolean group value reads as the column shows it, not as true or false", () => {
    const flagColumn: ListColumnViewModel = {
      field: "paid",
      label: "Bezahlt",
      type: "boolean",
      sortable: false,
    };
    const groups: DataTableServerGroups = {
      ...owner([group("yes", 2, { value: true }), group("no", 4, { value: false })]),
      field: "paid",
    };
    render(<NativeDataTable {...baseProps} columns={[flagColumn]} serverGroups={groups} />);
    expect(within(screen.getByTestId("list-section-yes")).queryByText("true")).toBeNull();
    expect(within(screen.getByTestId("list-section-yes")).getByText(/Yes/).textContent).toBe(
      "Bezahlt: Yes",
    );
    expect(within(screen.getByTestId("list-section-no")).getByText(/No/).textContent).toBe(
      "Bezahlt: No",
    );
  });

  test("a group value its column cannot name falls back to the raw value", () => {
    const groups: DataTableServerGroups = {
      ...owner([group("x", 2, { value: "zzz" })]),
      field: "unknown-field",
    };
    render(<NativeDataTable {...baseProps} serverGroups={groups} />);
    within(screen.getByTestId("list-section-x")).getByText("zzz");
  });

  test("on Android each section is its own card and the headings stay on the page", async () => {
    const original = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    try {
      const { InsetListContext } = await import("../detail-section-context.ts");
      render(
        <InsetListContext value>
          <NativeDataTable
            {...groupedProps(
              owner([
                group("active", 2, { label: "Laufend" }),
                group("rest", 4, { label: "Übrige" }),
              ]),
            )}
          />
        </InsetListContext>,
      );
      expect(sitsOnCard(screen.getByTestId("row-l1"))).toBe(true);
      expect(sitsOnCard(screen.getByTestId("row-l3"))).toBe(true);
      expect(sitsOnCard(screen.getByTestId("list-section-rest"))).toBe(false);
    } finally {
      Object.defineProperty(Platform, "OS", { value: original, configurable: true });
    }
  });

  test("on iOS a section's rows sit on a card and its heading does not", async () => {
    const original = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    try {
      const { InsetListContext } = await import("../detail-section-context.ts");
      render(
        <InsetListContext value>
          <NativeDataTable
            {...groupedProps(
              owner([
                group("active", 2, { label: "Laufend" }),
                group("rest", 4, { label: "Übrige" }),
              ]),
            )}
          />
        </InsetListContext>,
      );
      expect(sitsOnCard(screen.getByTestId("row-l1"))).toBe(true);
      expect(sitsOnCard(screen.getByTestId("row-l3"))).toBe(true);
      expect(sitsOnCard(screen.getByTestId("list-section-rest"))).toBe(false);
    } finally {
      Object.defineProperty(Platform, "OS", { value: original, configurable: true });
    }
  });
});

// Stands in for the gesture: a button that runs what a full swipe would run.
function StandInSwipeRow({
  actions,
  children,
}: {
  readonly actions: readonly { readonly id: string; readonly run: () => void }[];
  readonly children: ReactNode;
}): ReactNode {
  return (
    <>
      {actions.map((action) => (
        <button
          key={action.id}
          type="button"
          data-testid={`swipe-${action.id}-${action.id}`}
          onClick={action.run}
        >
          swipe
        </button>
      ))}
      {children}
    </>
  );
}

describe("a grouped native list with row actions", () => {
  async function withAndroid(run: () => Promise<void> | void): Promise<void> {
    const original = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    try {
      await run();
    } finally {
      Object.defineProperty(Platform, "OS", { value: original, configurable: true });
    }
  }

  const rowActions: DataTableProps["rowActions"] = [
    { id: "delete", label: "Löschen", style: "danger", onTrigger: () => {} },
  ];

  test("a swiped-away row leaves its section and the other sections keep theirs", async () => {
    await withAndroid(() => {
      render(
        <SystemControlsContext value={{ SwipeRow: StandInSwipeRow }}>
          <NativeToastHost schedule={() => () => {}}>
            <NativeDataTable
              {...groupedProps(
                owner([
                  group("active", 2, { label: "Laufend" }),
                  group("rest", 4, { label: "Übrige" }),
                ]),
              )}
              rowActions={rowActions}
            />
          </NativeToastHost>
        </SystemControlsContext>,
      );
      fireEvent.click(screen.getAllByTestId("swipe-delete-delete")[0] as HTMLElement);
      expect(renderedOrder()).toEqual([
        "list-section-active",
        "row-l2",
        "list-section-rest",
        "row-l3",
        "row-l4",
        "row-l5",
        "row-l6",
      ]);
    });
  });

  test("a long press on a row of a grouped list starts the selection", async () => {
    await withAndroid(async () => {
      render(
        <SystemControlsContext value={{ SwipeRow: StandInSwipeRow }}>
          <NativeToastHost schedule={() => () => {}}>
            <NativeDataTable
              {...groupedProps(
                owner([
                  group("active", 2, { label: "Laufend" }),
                  group("rest", 4, { label: "Übrige" }),
                ]),
              )}
              rowActions={rowActions}
            />
          </NativeToastHost>
        </SystemControlsContext>,
      );
      expect(screen.queryByTestId("selection-bar")).toBeNull();
      const target = screen.getByTestId("row-l1-open");
      jest.useFakeTimers();
      try {
        fireEvent.mouseDown(target);
        // Pressable's own hold delay is 500 ms.
        act(() => {
          jest.advanceTimersByTime(550);
        });
      } finally {
        jest.useRealTimers();
      }
      fireEvent.mouseUp(target);
      expect(screen.getByTestId("selection-count").textContent).toBe("1 selected");
    });
  });
});

describe("an ungrouped native list", () => {
  test("shows its rows without any section heading", () => {
    render(<NativeDataTable {...baseProps} />);
    for (const row of LEASE_ROWS) screen.getByTestId(`row-${row.id}`);
    expect(screen.queryAllByTestId(/^list-section-/)).toHaveLength(0);
  });
});
