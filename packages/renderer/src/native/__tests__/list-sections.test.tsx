// Lists in sections: groups the server counts, and the letters of a list sorted by its title.
import { describe, expect, jest, mock, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import type {
  DataTableServerGroup,
  DataTableServerGroups,
} from "../../data-table-aggregate-types.ts";
import type { ListRowViewModel } from "../../headless/index.ts";
import { screen, within } from "../../web/__tests__/test-utils.tsx";
import { LEASE_COLUMNS, LEASE_ROWS } from "../test-setup/lease-fixture.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import { leaseTable, renderTable, type TableProps, tap } from "./_list-stage.tsx";
import { onPlatform, renderNative, StandInSwipeRow, setPlatform } from "./native-test-utils.tsx";

mockSafeAreaContext();
const { NativeToastHost } = await import("../toast.tsx");
const { InsetListContext } = await import("../detail-section-context.ts");
const { COLORS } = await import("../palette.ts");
const { letterOf, letterSectionsOf, isSortedAscendingByTitle, MIN_ROWS_FOR_LETTER_SECTIONS } =
  await import("../list-letter-sections.ts");

/** Headings and rows from top to bottom. The list renders only a window of about ten items. */
const renderedOrder = (): string[] =>
  [...document.querySelectorAll("[data-testid]")]
    .map((element) => element.getAttribute("data-testid") ?? "")
    .filter((id) => /^(list-(section|letter)-[^-]+|row-[lr]\d)$/.test(id));

type GroupPatch = Partial<DataTableServerGroup>;

const group = (key: string, rowCount: number, patch: GroupPatch = {}): DataTableServerGroup => ({
  key,
  value: key,
  count: rowCount,
  measures: [],
  collapsed: false,
  rowCount,
  hasMore: false,
  loading: false,
  ...patch,
});

const owner = (groups: readonly DataTableServerGroup[], field = "status") =>
  ({
    field,
    groups,
    totalCount: groups.reduce((sum, entry) => sum + entry.count, 0),
    onToggle: mock((_key: string) => {}),
    onLoadMore: mock((_key: string) => {}),
    onHeaderVisible: mock((_key: string) => {}),
  }) satisfies DataTableServerGroups;

/** "active" owns l1-l2, "rest" the other four rows. */
const twoGroups = (active: GroupPatch = {}) =>
  owner([group("active", 2, { label: "Laufend", ...active }), group("rest", 4)]);

const section = (key: string) => screen.getByTestId(`list-section-${key}`);
const gone = (testId: string) => expect(screen.queryByTestId(testId)).toBeNull();

function SymbolName({ name }: { readonly name: string }): ReactNode {
  return <span data-testid={`symbol-${name}`} />;
}

function sitsOnCard(element: HTMLElement): boolean {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const [r, g, b] = getComputedStyle(node).backgroundColor.match(/\d+/g) ?? [];
    const hex = [r, g, b].map((part) => Number(part).toString(16).padStart(2, "0")).join("");
    if (`#${hex}` === COLORS.card) return true;
  }
  return false;
}

describe("a grouped native list", () => {
  test("each heading stands above exactly the rows its group owns", () => {
    renderTable({
      rows: LEASE_ROWS.slice(0, 4),
      serverGroups: owner([group("active", 2), group("notice", 1), group("ended", 1)]),
    });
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

  test("a collapsed group shows only its folded heading, a tap asks to toggle", async () => {
    const serverGroups = twoGroups({ collapsed: true, count: 9, hasMore: true });
    renderTable({ serverGroups }, { controls: { Symbol: SymbolName } });
    gone("row-l1");
    gone("row-l2");
    gone("list-section-active-more");
    screen.getByTestId("row-l3");
    const symbolIn = (key: string) =>
      section(key).querySelector("[data-testid^=symbol-]")?.getAttribute("data-testid");
    expect(symbolIn("active")).toBe("symbol-chevron-right");
    expect(symbolIn("rest")).toBe("symbol-chevron-down");
    await tap("list-section-active");
    expect(serverGroups.onToggle).toHaveBeenCalledWith("active");
  });

  test("a heading on screen asks for its rows, and again after a filter change", () => {
    const [before, after] = [owner([group("active", 0)]), owner([group("active", 0)])];
    const { update } = renderTable({ rows: [], serverGroups: before });
    expect(before.onHeaderVisible).toHaveBeenCalledWith("active");
    update({ rows: [], serverGroups: after });
    expect(after.onHeaderVisible).toHaveBeenCalledWith("active");
  });

  test("a group with more rows on the server offers to load them", async () => {
    const serverGroups = twoGroups({ count: 9, hasMore: true });
    renderTable({ serverGroups });
    gone("list-section-rest-more");
    await tap("list-section-active-more");
    expect(serverGroups.onLoadMore).toHaveBeenCalledWith("active");
  });

  const paid = { field: "paid", label: "Bezahlt", type: "boolean", sortable: false } as const;
  test.each<[string, string, DataTableServerGroup["value"], string]>([
    ["its label in the column", "status", "active", "Laufend"],
    ["(empty) when it has none", "status", null, "(empty)"],
    ["the column's Yes, not true", "paid", true, "Bezahlt: Yes"],
    ["the column's No, not false", "paid", false, "Bezahlt: No"],
    ["itself when no column names it", "unknown-field", "zzz", "zzz"],
  ])("a group without a label is named after its value: %s", (_name, field, value, title) => {
    const serverGroups = owner([group("a", 2, { value })], field);
    renderTable({ columns: [...LEASE_COLUMNS, paid], serverGroups });
    within(section("a")).getByText(title);
  });

  describe("as cards", () => {
    onPlatform("ios");

    test.each(["android", "ios"])("on %s the rows sit on a card, the headings do not", (os) => {
      setPlatform(os);
      const table = leaseTable({ serverGroups: twoGroups() });
      renderNative(<InsetListContext value>{table}</InsetListContext>);
      const parts = [screen.getByTestId("row-l1"), section("rest"), screen.getByTestId("row-l3")];
      expect(parts.map(sitsOnCard)).toEqual([true, false, true]);
    });
  });

  describe("with row actions on Android", () => {
    onPlatform("android");

    const renderSwipeable = () =>
      renderNative(
        <NativeToastHost schedule={() => () => {}}>
          {leaseTable({
            serverGroups: twoGroups(),
            rowActions: [{ id: "delete", label: "Delete", style: "danger", onTrigger: () => {} }],
          })}
        </NativeToastHost>,
        { controls: { SwipeRow: StandInSwipeRow } },
      );

    test("a swiped-away row leaves its section and the other sections keep theirs", () => {
      renderSwipeable();
      fireEvent.click(screen.getAllByTestId("swipe-delete")[0] as HTMLElement);
      const kept = ["row-l3", "row-l4", "row-l5", "row-l6"];
      expect(renderedOrder()).toEqual([
        "list-section-active",
        "row-l2",
        "list-section-rest",
        ...kept,
      ]);
    });

    test("a long press on a row starts the selection", () => {
      renderSwipeable();
      gone("selection-bar");
      const row = screen.getByTestId("row-l1-open");
      jest.useFakeTimers();
      try {
        fireEvent.mouseDown(row);
        // Pressable's own hold delay is 500 ms.
        act(() => void jest.advanceTimersByTime(550));
      } finally {
        jest.useRealTimers();
      }
      fireEvent.mouseUp(row);
      expect(screen.getByTestId("selection-count").textContent).toBe("1 selected");
    });
  });
});

test("an ungrouped list shows its rows without any heading", () => {
  renderTable();
  expect(renderedOrder()).toEqual(LEASE_ROWS.map((row) => `row-${row.id}`));
});

const named = (id: string, tenant: string): ListRowViewModel => ({ id, values: { id, tenant } });
const byTitle = { field: "tenant", dir: "asc" } as const;

describe("the letters of a list", () => {
  test.each([
    ["Ärztin", "de", "A"],
    ["émile", "fr", "E"],
    ["42 Garage", "de", "#"],
    ["", "de", "#"],
  ])("%p in %s goes under %s", (title, locale, letter) => {
    expect(letterOf(title, locale)).toBe(letter);
  });

  test("# comes last and a letter keeps one section however the rows arrive", () => {
    const rows = [
      named("a", "1 Eins"),
      named("b", "Anna"),
      named("c", "Berta"),
      named("d", "Ärger"),
    ];
    const sections = letterSectionsOf(rows, LEASE_COLUMNS, "de", (key) => key);
    expect(sections.map(({ letter, data }) => [letter, data.map((row) => row.id)])).toEqual([
      ["A", ["b", "d"]],
      ["B", ["c"]],
      ["#", ["a"]],
    ]);
  });

  test("only ascending order on the title column counts as sorted by title", () => {
    const orders = [
      byTitle,
      { field: "tenant", dir: "desc" },
      { field: "property", dir: "asc" },
      null,
    ] as const;
    expect(orders.map((sort) => isSortedAscendingByTitle(LEASE_COLUMNS, sort))).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});

describe("a native list sorted by its title", () => {
  const TEN = ["Anna", "Ärztin Berg", "Anton", "Émile", "F0", "F1", "F2", "F3", "F4", "F5"].map(
    (name, index) => named(`r${index}`, name),
  );
  const letters = () => renderedOrder().filter((id) => id.startsWith("list-letter-"));

  test("stands in sections headed by the first letter once it has ten rows", () => {
    expect(TEN).toHaveLength(MIN_ROWS_FOR_LETTER_SECTIONS);
    renderTable({ sort: byTitle, rows: TEN });
    expect(renderedOrder().slice(0, 6)).toEqual([
      "list-letter-A",
      "row-r0",
      "row-r1",
      "row-r2",
      "list-letter-E",
      "row-r3",
    ]);
  });

  test("rows loaded later join their section instead of repeating its heading", () => {
    const nine = TEN.slice(1).map(({ id }) => named(id, `Bernd ${id}`));
    const { update } = renderTable({ sort: byTitle, rows: nine });
    expect(letters()).toEqual([]);
    update({ sort: byTitle, rows: [...nine, named("late", "Bruno")] });
    expect(letters()).toEqual(["list-letter-B"]);
  });

  test.each<[string, TableProps]>([
    ["with fewer than ten rows", { sort: byTitle, rows: TEN.slice(1) }],
    ["in another order", { sort: { field: "tenant", dir: "desc" }, rows: TEN }],
    ["unsorted", { rows: TEN }],
  ])("has no headings %s", (_name, props) => {
    renderTable(props);
    expect(letters()).toEqual([]);
    expect(renderedOrder()).toContain("row-r1");
  });
});
