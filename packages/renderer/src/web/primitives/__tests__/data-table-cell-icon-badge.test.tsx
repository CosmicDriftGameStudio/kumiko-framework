import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { defaultPrimitives } from "../index.tsx";

const { DataTable } = defaultPrimitives;
type TableProps = ComponentProps<typeof DataTable>;

const NAME_COLUMN = { field: "name", label: "Name", type: "text", sortable: false } as const;
const URL_COLUMN = {
  field: "cover",
  label: "Cover",
  type: "text",
  sortable: false,
  renderer: { format: "image" },
} as const;
const IMAGE_COLUMN = { ...URL_COLUMN, fileDisplay: { kind: "image" } } as const;
const PICTURE_URL = "https://cdn.example.com/a.png";

// Rows get the ids r1, r2, … in the order of `values`.
function renderTable(
  columns: TableProps["columns"],
  ...values: TableProps["rows"][number]["values"][]
): void {
  const rows = values.map((rowValues, index) => ({ id: `r${index + 1}`, values: rowValues }));
  render(<DataTable columns={columns} rows={rows} testId="t" />);
}

const cellOf = (rowId: string, field: string) => screen.getByTestId(`cell-${rowId}-${field}`);
const headerOf = (name: string) => screen.getByRole("columnheader", { name });

describe("DataTable cell icon, badge detail and image URL", () => {
  test("iconField draws the row's icon left of the value in the tone's colour", () => {
    renderTable([{ ...NAME_COLUMN, iconField: "icon", iconToneField: "tone" }], {
      name: "Pump",
      icon: "flag",
      tone: "positive",
    });
    const cell = cellOf("r1", "name");
    const icon = cell.querySelector('[data-cell-icon="flag"]');
    expect(icon?.querySelector("svg")?.getAttribute("class")).toContain("text-status-ok");
    expect(cell.textContent).toBe("Pump");
  });

  test("an unknown icon key draws no icon", () => {
    renderTable([{ ...NAME_COLUMN, iconField: "icon" }], { name: "Pump", icon: "no-such-icon" });
    expect(cellOf("r1", "name").querySelector("[data-cell-icon]")).toBeNull();
  });

  test("iconField on a hint column stands on the sentence line with the detail below", () => {
    const hint = { emptyLabel: "none", reasonLabel: "why", detailField: "detail" };
    renderTable([{ ...NAME_COLUMN, iconField: "icon", hint }], {
      name: "Call back",
      icon: "phone",
      detail: "Due today",
    });
    const cell = cellOf("r1", "name");
    expect(cell.querySelector('[data-cell-icon="phone"]')).not.toBeNull();
    expect(cell.textContent).toContain("Call back");
    expect(cell.textContent).toContain("Due today");
  });

  test("badgeDetailField draws a muted line under the badge", () => {
    renderTable([{ ...NAME_COLUMN, display: "badge", badgeDetailField: "detail" }], {
      name: "Open",
      detail: "since Monday",
    });
    const detail = screen.getByText("since Monday");
    expect(detail.className).toContain("text-muted-foreground");
    expect(detail.previousElementSibling?.textContent).toBe("Open");
  });

  test("badgeDetailField draws nothing when the row has no detail", () => {
    renderTable([{ ...NAME_COLUMN, display: "badge", badgeDetailField: "detail" }], {
      name: "Open",
    });
    expect(cellOf("r1", "name").textContent).toBe("Open");
  });

  test("the info and violet tones draw blue and violet pills", () => {
    renderTable(
      [{ ...NAME_COLUMN, display: "badge", badgeToneField: "tone" }],
      { name: "Blue", tone: "info" },
      { name: "Purple", tone: "violet" },
    );
    const pillOf = (id: string) =>
      cellOf(id, "name").querySelector("[data-status-dot]")?.parentElement;
    expect(pillOf("r1")?.className).toContain("text-status-active");
    expect(pillOf("r2")?.className).toContain("text-status-violet");
  });

  test("an image column draws an http(s) URL value as a thumbnail", () => {
    renderTable([IMAGE_COLUMN], { cover: PICTURE_URL }, { cover: "javascript:alert(1)" });
    const img = cellOf("r1", "cover").querySelector("img");
    expect(img?.getAttribute("src")).toBe(PICTURE_URL);
    expect(cellOf("r2", "cover").querySelector("img[src^='javascript']")).toBeNull();
  });

  test("an image column draws a same-origin file link as a thumbnail", () => {
    renderTable([IMAGE_COLUMN], { cover: "/api/files/link/abc" });
    const img = cellOf("r1", "cover").querySelector("img");
    expect(img?.getAttribute("src")).toBe("/api/files/link/abc");
  });

  test("an image column does not load a non-file same-origin path", () => {
    renderTable([IMAGE_COLUMN], { cover: "/api/auth/logout" });
    expect(cellOf("r1", "cover").querySelector("img")).toBeNull();
  });

  test("a column with only an image renderer keeps its header text for screen readers only", () => {
    renderTable([URL_COLUMN], { cover: PICTURE_URL });
    expect(headerOf("Cover").querySelector(".sr-only")?.textContent).toBe("Cover");
  });

  test("an image column keeps its header text for screen readers only", () => {
    renderTable([NAME_COLUMN, IMAGE_COLUMN], { name: "Pump", cover: PICTURE_URL });
    expect(headerOf("Cover").querySelector(".sr-only")?.textContent).toBe("Cover");
    expect(headerOf("Name").querySelector(".sr-only")).toBeNull();
  });
});
