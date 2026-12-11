import { afterEach, describe, expect, test } from "bun:test";
import type { ListRowViewModel } from "../../headless/index.ts";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { letterOf, letterSectionsOf, isSortedAscendingByTitle, MIN_ROWS_FOR_LETTER_SECTIONS } =
  await import("../list-letter-sections.ts");
const { LEASE_COLUMNS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

function named(id: string, tenant: string): ListRowViewModel {
  return { id, values: { id, tenant } };
}

const NAMES: readonly ListRowViewModel[] = [
  named("r1", "Anna"),
  named("r2", "Ärztin Berg"),
  named("r3", "Berta"),
  named("r4", "Émile"),
  named("r5", "42 Garage"),
];

function renderedOrder(): string[] {
  return [...document.querySelectorAll("[data-testid]")]
    .map((element) => element.getAttribute("data-testid") ?? "")
    .filter((id) => /^(list-letter-.+|row-r\d)$/.test(id));
}

const tenantAscending = { field: "tenant", dir: "asc" } as const;

function props(overrides: Partial<DataTableProps>): DataTableProps {
  return { columns: LEASE_COLUMNS, rows: NAMES, testId: "names", ...overrides };
}

describe("letterOf", () => {
  test("folds accents to the base letter", () => {
    expect(letterOf("Ärztin", "de")).toBe("A");
    expect(letterOf("émile", "fr")).toBe("E");
  });

  test("a title without a leading letter goes under #", () => {
    expect(letterOf("42 Garage", "de")).toBe("#");
    expect(letterOf("", "de")).toBe("#");
  });
});

describe("letterSectionsOf", () => {
  test("puts # last and keeps a letter in one section however the rows arrive", () => {
    const sections = letterSectionsOf(
      [named("a", "1 Eins"), named("b", "Anna"), named("c", "Berta"), named("d", "Ärger")],
      LEASE_COLUMNS,
      "de",
      (key) => key,
    );
    expect(sections.map((section) => [section.letter, section.data.map((row) => row.id)])).toEqual([
      ["A", ["b", "d"]],
      ["B", ["c"]],
      ["#", ["a"]],
    ]);
  });
});

describe("isSortedAscendingByTitle", () => {
  test("holds only for ascending order on the title column", () => {
    expect(isSortedAscendingByTitle(LEASE_COLUMNS, tenantAscending)).toBe(true);
    expect(isSortedAscendingByTitle(LEASE_COLUMNS, { field: "tenant", dir: "desc" })).toBe(false);
    expect(isSortedAscendingByTitle(LEASE_COLUMNS, { field: "property", dir: "asc" })).toBe(false);
    expect(isSortedAscendingByTitle(LEASE_COLUMNS, null)).toBe(false);
  });
});

describe("a native list sorted by its title", () => {
  test("stands in sections headed by the first letter once it has ten rows", () => {
    // The list renders only a window of items, so only the start of the order is asserted.
    const rows = [
      named("r1", "Anna"),
      named("r2", "Ärztin Berg"),
      named("r3", "Anton"),
      named("r4", "Émile"),
      ...Array.from({ length: 6 }, (_, index) => named(`r${index + 5}`, `Fritz ${index}`)),
    ];
    expect(rows).toHaveLength(MIN_ROWS_FOR_LETTER_SECTIONS);
    render(<NativeDataTable {...props({ sort: tenantAscending, rows })} />);
    expect(renderedOrder().slice(0, 6)).toEqual([
      "list-letter-A",
      "row-r1",
      "row-r2",
      "row-r3",
      "list-letter-E",
      "row-r4",
    ]);
  });

  test("rows loaded later join their section instead of repeating its heading", () => {
    const first = Array.from({ length: MIN_ROWS_FOR_LETTER_SECTIONS - 1 }, (_, index) =>
      named(`r${index}`, `Bernd ${index}`),
    );
    const view = render(<NativeDataTable {...props({ sort: tenantAscending, rows: first })} />);
    expect(renderedOrder()).not.toContain("list-letter-B");
    view.rerender(
      <NativeDataTable
        {...props({ sort: tenantAscending, rows: [...first, named("late", "Bruno")] })}
      />,
    );
    expect(renderedOrder().filter((id) => id === "list-letter-B")).toHaveLength(1);
  });

  test("shows no heading above fewer than ten rows", () => {
    render(<NativeDataTable {...props({ sort: tenantAscending, rows: NAMES })} />);
    expect(renderedOrder().filter((id) => id.startsWith("list-letter-"))).toEqual([]);
    expect(renderedOrder()).toContain("row-r1");
  });

  test("has no sections in another order", () => {
    render(<NativeDataTable {...props({ sort: { field: "tenant", dir: "desc" } })} />);
    expect(renderedOrder().filter((id) => id.startsWith("list-letter-"))).toEqual([]);
  });

  test("has no sections unsorted", () => {
    render(<NativeDataTable {...props({})} />);
    expect(renderedOrder().filter((id) => id.startsWith("list-letter-"))).toEqual([]);
  });
});
