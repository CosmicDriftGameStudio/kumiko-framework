import { describe, expect, test } from "bun:test";
import { renderHook } from "@testing-library/react";
import { useViewColumns } from "../use-view-columns.ts";

const columns = [{ field: "a" }, { field: "b" }, { field: "c" }];
const view = {
  density: "comfortable" as const,
  viewIsDefault: false,
  onViewReset: () => {},
  columns: [
    { field: "c", visible: true },
    { field: "a", visible: false },
    { field: "b", visible: true },
  ],
};

describe("useViewColumns", () => {
  test("without a view the columns pass through", () => {
    const { result } = renderHook(() => useViewColumns(columns, undefined, false));
    expect(result.current).toEqual(columns);
  });

  test("hides invisible columns and orders the table layout by the view", () => {
    const { result } = renderHook(() => useViewColumns(columns, view, false));
    expect(result.current.map((c) => c.field)).toEqual(["c", "b"]);
  });

  test("narrow layout keeps the schema order", () => {
    const { result } = renderHook(() => useViewColumns(columns, view, true));
    expect(result.current.map((c) => c.field)).toEqual(["b", "c"]);
  });
});
