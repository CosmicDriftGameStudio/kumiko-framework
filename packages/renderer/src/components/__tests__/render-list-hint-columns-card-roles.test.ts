import { describe, expect, test } from "bun:test";
import type { EntityListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { cardColumnRoles } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ListColumnViewModel } from "../../headless/index.ts";
import { withCellStyleColumns } from "../render-list-hint-columns.ts";

const baseColumns: readonly ListColumnViewModel[] = [
  { field: "number", label: "Number", type: "text", sortable: false },
  { field: "customer", label: "Customer", type: "text", sortable: false },
  { field: "createdAt", label: "Created", type: "timestamp", sortable: false },
  { field: "updatedAt", label: "Updated", type: "timestamp", sortable: false },
];

function screenWith(columns: EntityListScreenDefinition["columns"]): EntityListScreenDefinition {
  return { id: "orders", type: "entityList", entity: "order", columns };
}

describe("withCellStyleColumns: card roles", () => {
  test("cardTitle and cardTime reach the column view models", () => {
    const columns = withCellStyleColumns(
      baseColumns,
      screenWith([
        "number",
        { field: "customer", cardTitle: true },
        "createdAt",
        { field: "updatedAt", cardTime: true },
      ]),
    );
    expect(columns.find((col) => col.field === "customer")?.cardTitle).toBe(true);
    expect(columns.find((col) => col.field === "updatedAt")?.cardTime).toBe(true);
    expect(columns.find((col) => col.field === "number")?.cardTitle).toBeUndefined();
  });

  test("cardColumnRoles on the enriched columns picks the declared title and time", () => {
    const columns = withCellStyleColumns(
      baseColumns,
      screenWith([
        "number",
        { field: "customer", cardTitle: true },
        "createdAt",
        { field: "updatedAt", cardTime: true },
      ]),
    );
    const roles = cardColumnRoles(columns);
    expect(roles.title?.field).toBe("customer");
    expect(roles.time?.field).toBe("updatedAt");
    // The time column stays a meta line, so the web card keeps drawing it.
    expect(roles.meta.map((col) => col.field)).toContain("updatedAt");
  });

  test("without the flags the heuristic still applies", () => {
    const columns = withCellStyleColumns(
      baseColumns,
      screenWith(["number", "customer", "createdAt", "updatedAt"]),
    );
    const roles = cardColumnRoles(columns);
    expect(roles.title?.field).toBe("number");
    expect(roles.time?.field).toBe("createdAt");
  });
});
