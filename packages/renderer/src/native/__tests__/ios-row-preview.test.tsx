import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { initialsOf } = await import("../row-initials.ts");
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

describe("initials avatar on iOS", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Platform.OS = "ios";
  });
  afterEach(() => {
    Platform.OS = originalOs;
  });

  test("a row without status tone shows the initials of its title", () => {
    render(<NativeDataTable columns={NO_STATUS_COLUMNS} rows={LEASE_ROWS} />);
    expect(screen.getAllByTestId("row-avatar")).toHaveLength(LEASE_ROWS.length);
  });

  test("a row with a status keeps its status tile", () => {
    render(<NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS.slice(0, 2)} />);
    expect(screen.queryByTestId("row-avatar")).toBeNull();
  });

  test("Android keeps no avatar here", () => {
    Platform.OS = "android";
    render(<NativeDataTable columns={NO_STATUS_COLUMNS} rows={LEASE_ROWS} />);
    expect(screen.queryByTestId("row-avatar")).toBeNull();
  });
});
