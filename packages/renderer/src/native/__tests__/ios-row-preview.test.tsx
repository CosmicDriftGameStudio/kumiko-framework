import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ComponentProps, ReactNode } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import type { NativeSystemControls } from "../system-controls.ts";

await import("../test-setup/react-native-web-alias.ts");
const { Platform, StyleSheet } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { initialsOf } = await import("../row-initials.ts");
const { rowPreviewOf } = await import("../row-detail-content.ts");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { NativeThemeProvider } = await import("../theme.tsx");
const { COLORS } = await import("../palette.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

const NO_STATUS_COLUMNS = LEASE_COLUMNS.filter((col) => col.field !== "status");

describe("initialsOf", () => {
  test("takes the first letter of first and last word, capitalised", () => {
    expect(initialsOf("Anna Becker")).toBe("AB");
    expect(initialsOf("jonas von Weber")).toBe("JW");
  });

  test("a single word gives one letter, an empty title none", () => {
    expect(initialsOf("Familie")).toBe("F");
    expect(initialsOf("   ")).toBe("");
  });
});

const TONED_COLUMNS = LEASE_COLUMNS.map((column) =>
  column.field === "status"
    ? { ...column, optionTones: { active: "ok", "notice-given": "warn" } as const }
    : column,
);

describe("initials avatar on iOS", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Platform.OS = "ios";
  });
  afterEach(() => {
    Platform.OS = originalOs;
  });

  test("a list that names its person column shows the initials of that column", () => {
    const columns = NO_STATUS_COLUMNS.map((col) =>
      col.field === "tenant" ? { ...col, cardAvatar: true as const } : col,
    );
    render(<NativeDataTable columns={columns} rows={LEASE_ROWS} />);
    expect(screen.getAllByTestId("row-avatar")).toHaveLength(LEASE_ROWS.length);
  });

  test("without a declared person column no row wears initials", () => {
    render(<NativeDataTable columns={NO_STATUS_COLUMNS} rows={LEASE_ROWS} />);
    expect(screen.queryByTestId("row-avatar")).toBeNull();
  });

  test("a brand look keeps the initials of the title on rows without a status", () => {
    render(
      <NativeThemeProvider theme={{ ...COLORS, brandLook: true }}>
        <NativeDataTable columns={NO_STATUS_COLUMNS} rows={LEASE_ROWS} />
      </NativeThemeProvider>,
    );
    expect(screen.getAllByTestId("row-avatar")).toHaveLength(LEASE_ROWS.length);
  });

  test("a row with a status shows no tile and no avatar, a dot only for an exception", () => {
    render(<NativeDataTable columns={TONED_COLUMNS} rows={LEASE_ROWS.slice(1, 3)} />);
    expect(screen.queryByTestId("row-avatar")).toBeNull();
    expect(screen.queryByTestId("row-tile")).toBeNull();
    expect(screen.getAllByTestId("row-status-dot")).toHaveLength(1);
  });

  test("Android wears the initials of a declared person column too", () => {
    Platform.OS = "android";
    const columns = NO_STATUS_COLUMNS.map((col) =>
      col.field === "tenant" ? { ...col, cardAvatar: true as const } : col,
    );
    render(<NativeDataTable columns={columns} rows={LEASE_ROWS} />);
    expect(screen.getAllByTestId("row-avatar")).toHaveLength(LEASE_ROWS.length);
  });

  test("Android keeps no avatar here", () => {
    Platform.OS = "android";
    render(<NativeDataTable columns={NO_STATUS_COLUMNS} rows={LEASE_ROWS} />);
    expect(screen.queryByTestId("row-avatar")).toBeNull();
  });
});

describe("symbol row on iOS", () => {
  const originalOs = Platform.OS;
  afterEach(() => {
    Platform.OS = originalOs;
  });

  const symbolColumns = [
    ...NO_STATUS_COLUMNS,
    {
      field: "kind",
      label: "Art",
      type: "text" as const,
      sortable: false,
      cardSymbol: { house: "home" },
    },
  ];
  const symbolRows = LEASE_ROWS.map((row, index) => ({
    ...row,
    values: { ...row.values, kind: index === 0 ? "house" : "unknown" },
  }));

  test("a row whose value the map knows draws the symbol and no avatar, other rows none", () => {
    Platform.OS = "ios";
    const columns = symbolColumns.map((col) =>
      col.field === "tenant" ? { ...col, cardAvatar: true as const } : col,
    );
    render(<NativeDataTable columns={columns} rows={symbolRows} />);
    expect(screen.getAllByTestId("row-symbol")).toHaveLength(1);
    expect(screen.getAllByTestId("row-avatar")).toHaveLength(symbolRows.length - 1);
  });

  test("a drawn symbol replaces the column's text, an unknown value stays as text", () => {
    Platform.OS = "ios";
    render(<NativeDataTable columns={symbolColumns} rows={symbolRows} />);
    expect(screen.queryByText("house")).toBeNull();
    expect(screen.getAllByText("unknown")).toHaveLength(symbolRows.length - 1);
  });

  test("a value that is only part of a title word stays as text", () => {
    Platform.OS = "android";
    const columns = [
      { field: "title", label: "Titel", type: "text" as const, sortable: false },
      {
        field: "kind",
        label: "Art",
        type: "text" as const,
        sortable: false,
        cardSymbol: { house: "home" },
      },
    ];
    const rows = [{ id: "1", values: { id: "1", title: "Warehouse", kind: "house" } }];
    render(<NativeDataTable columns={columns} rows={rows} />);
    screen.getByText("house");
  });

  test("Android and a brand look draw no symbol", () => {
    Platform.OS = "android";
    const { unmount } = render(<NativeDataTable columns={symbolColumns} rows={symbolRows} />);
    expect(screen.queryByTestId("row-symbol")).toBeNull();
    screen.getByText("house");
    unmount();
    Platform.OS = "ios";
    render(
      <NativeThemeProvider theme={{ ...COLORS, brandLook: true }}>
        <NativeDataTable columns={symbolColumns} rows={symbolRows} />
      </NativeThemeProvider>,
    );
    expect(screen.queryByTestId("row-symbol")).toBeNull();
    screen.getByText("house");
  });
});

type MenuProps = ComponentProps<NonNullable<NativeSystemControls["Menu"]>>;

const seenPreviews: MenuProps["preview"][] = [];

function PreviewRecorder({ preview, children }: MenuProps): ReactNode {
  seenPreviews.push(preview);
  return children;
}

describe("the card above a row's hold menu", () => {
  const originalOs = Platform.OS;
  afterEach(() => {
    Platform.OS = originalOs;
  });

  function previewsOf(os: "ios" | "android"): MenuProps["preview"][] {
    Platform.OS = os;
    seenPreviews.length = 0;
    render(
      <SystemControlsContext value={{ Menu: PreviewRecorder }}>
        <RowDetailContext value={() => {}}>
          <NativeDataTable
            columns={LEASE_COLUMNS}
            rows={LEASE_ROWS.slice(0, 1)}
            rowActions={[{ id: "print", label: "Drucken", onTrigger: () => {} }]}
          />
        </RowDetailContext>
      </SystemControlsContext>,
    );
    return [...seenPreviews];
  }

  test("iPhone: names the row and lists its filled columns without repeating the title", () => {
    const preview = previewsOf("ios").find((candidate) => candidate !== undefined);
    expect(preview?.title).toBe("Anna Becker");
    expect(preview?.rows.length).toBeGreaterThan(0);
    expect(preview?.rows.length).toBeLessThanOrEqual(5);
    expect(preview?.rows.map((entry) => entry.value)).not.toContain("Anna Becker");
    expect(preview?.rows.map((entry) => entry.value)).not.toContain("—");
  });

  test("Android has no such card", () => {
    expect(previewsOf("android").filter((candidate) => candidate !== undefined)).toEqual([]);
  });
});

const seenFillStyles: MenuProps["fillStyle"][] = [];

function StyleRecorder({ fillStyle, children }: MenuProps): ReactNode {
  seenFillStyles.push(fillStyle);
  return children;
}

describe("a row with a hold menu and a labelled button", () => {
  test("the menu's wrapper takes the text's share of the line, not the view inside it", () => {
    const originalOs = Platform.OS;
    Platform.OS = "ios";
    seenFillStyles.length = 0;
    render(
      <SystemControlsContext value={{ Menu: StyleRecorder }}>
        <RowDetailContext value={() => {}}>
          <NativeDataTable
            columns={LEASE_COLUMNS}
            rows={LEASE_ROWS.slice(0, 1)}
            rowActions={[
              { id: "print", label: "Print", onTrigger: () => {} },
              { id: "check-in", label: "Check in", display: "button", onTrigger: () => {} },
            ]}
          />
        </RowDetailContext>
      </SystemControlsContext>,
    );
    Platform.OS = originalOs;
    expect(seenFillStyles.map((style) => StyleSheet.flatten(style)?.minWidth)).toContain("60%");
  });
});

describe("rowPreviewOf", () => {
  test("a value that is only a dash is no preview line", () => {
    const preview = rowPreviewOf("Roof", [
      { field: "todo", label: "To do", value: "\u2014", tone: undefined },
      { field: "due", label: "Due", value: " \u2013 ", tone: undefined },
      { field: "note", label: "Note", value: "-", tone: undefined },
      { field: "unit", label: "Unit", value: "4B", tone: undefined },
    ]);
    expect(preview?.rows).toEqual([{ label: "Unit", value: "4B" }]);
  });
});
