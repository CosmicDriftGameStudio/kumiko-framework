import { afterEach, describe, expect, test } from "bun:test";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeThemeProvider } = await import("../theme.tsx");
const { COLORS } = await import("../palette.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

const originalOs = Platform.OS;
afterEach(() => {
  cleanup();
  Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
});

function titleWeight(name: string): string {
  return getComputedStyle(screen.getByText(name)).fontWeight;
}

describe("a list row on the phone", () => {
  test("leaves out a column the view hides", () => {
    const view: NonNullable<DataTableProps["view"]> = {
      columns: LEASE_COLUMNS.map((column) => ({
        field: column.field,
        visible: column.field !== "property",
      })),
      density: "comfortable",
      viewIsDefault: true,
      onViewReset: () => {},
    };
    render(<NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS} view={view} />);
    expect(screen.queryByText(/Lindenstraße 12, 2\. OG links/)).toBeNull();
    screen.getByText("Anna Becker");
  });

  test("shows the title in regular weight in the system look, bold where the column asks for emphasis", () => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    const { unmount } = render(<NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS} />);
    expect(titleWeight("Anna Becker")).toBe("400");
    unmount();
    const emphasized = LEASE_COLUMNS.map((column) =>
      column.field === "tenant" ? { ...column, emphasis: true as const } : column,
    );
    render(<NativeDataTable columns={emphasized} rows={LEASE_ROWS} />);
    expect(titleWeight("Anna Becker")).not.toBe("400");
  });

  test("keeps the heavy title in the brand look and on Android", () => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    const { unmount } = render(
      <NativeThemeProvider theme={{ ...COLORS, brandLook: true }}>
        <NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS} />
      </NativeThemeProvider>,
    );
    expect(titleWeight("Anna Becker")).not.toBe("400");
    unmount();
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    render(<NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS} />);
    expect(titleWeight("Anna Becker")).not.toBe("400");
  });

  test("a time column with its own label reads as a labelled line, not as the trailing time", () => {
    const columns: DataTableProps["columns"] = [
      { field: "name", label: "Device", type: "text", sortable: false },
      { field: "seen", label: "Last active", type: "timestamp", sortable: false, cardLabel: true },
    ];
    render(
      <NativeDataTable
        columns={columns}
        rows={[{ id: "d1", values: { id: "d1", name: "iPhone", seen: "2026-12-18T12:25:00Z" } }]}
      />,
    );
    expect(screen.getByText(/Last active: /).textContent).toContain("Last active: ");
  });
});
