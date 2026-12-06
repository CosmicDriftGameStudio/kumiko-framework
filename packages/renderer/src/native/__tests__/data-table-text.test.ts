import { describe, expect, test } from "bun:test";
import type { ListColumnViewModel, ListRowViewModel } from "../../headless/index.ts";

await import("../test-setup/react-native-web-alias.ts");
const { rowStatusTone } = await import("../data-table-text.ts");

const status: ListColumnViewModel = {
  field: "status",
  label: "Status",
  type: "select",
  sortable: false,
};
const severity: ListColumnViewModel = {
  field: "severity",
  label: "Schweregrad",
  type: "select",
  sortable: false,
  optionTones: { minor: "warn" },
};
const row: ListRowViewModel = {
  id: "1",
  values: { id: "1", status: "monitoring", severity: "minor" },
};

describe("rowStatusTone", () => {
  test("takes the tone of the first status or badge column that has one", () => {
    expect(rowStatusTone([status, severity], row, status, undefined)).toBe("warn");
  });

  test("falls back to the tone of the row itself", () => {
    expect(rowStatusTone([status], row, status, () => "bad")).toBe("bad");
  });

  test("is undefined when nothing carries a tone", () => {
    expect(rowStatusTone([status], row, status, undefined)).toBeUndefined();
  });
});
