import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { defaultPrimitives } from "../index.tsx";

const { DataTable } = defaultPrimitives;

const NAME_COLUMN = { field: "name", label: "Name", type: "text", sortable: false } as const;

describe("DataTable cell icon, badge detail and image URL", () => {
  test("iconField draws the row's icon left of the value in the tone's colour", () => {
    render(
      <DataTable
        columns={[{ ...NAME_COLUMN, iconField: "icon", iconToneField: "tone" }]}
        rows={[{ id: "r1", values: { name: "Pump", icon: "flag", tone: "positive" } }]}
        testId="t"
      />,
    );
    const cell = screen.getByTestId("cell-r1-name");
    const icon = cell.querySelector('[data-cell-icon="flag"]');
    expect(icon?.querySelector("svg")?.getAttribute("class")).toContain("text-status-ok");
    expect(cell.textContent).toBe("Pump");
  });

  test("an unknown icon key draws no icon", () => {
    render(
      <DataTable
        columns={[{ ...NAME_COLUMN, iconField: "icon" }]}
        rows={[{ id: "r1", values: { name: "Pump", icon: "no-such-icon" } }]}
        testId="t"
      />,
    );
    expect(screen.getByTestId("cell-r1-name").querySelector("[data-cell-icon]")).toBeNull();
  });

  test("iconField on a hint column stands on the sentence line with the detail below", () => {
    render(
      <DataTable
        columns={[
          {
            ...NAME_COLUMN,
            iconField: "icon",
            hint: { emptyLabel: "none", reasonLabel: "why", detailField: "detail" },
          },
        ]}
        rows={[{ id: "r1", values: { name: "Call back", icon: "phone", detail: "Due today" } }]}
        testId="t"
      />,
    );
    const cell = screen.getByTestId("cell-r1-name");
    expect(cell.querySelector('[data-cell-icon="phone"]')).not.toBeNull();
    expect(cell.textContent).toContain("Call back");
    expect(cell.textContent).toContain("Due today");
  });

  test("badgeDetailField draws a muted line under the badge", () => {
    render(
      <DataTable
        columns={[{ ...NAME_COLUMN, display: "badge", badgeDetailField: "detail" }]}
        rows={[{ id: "r1", values: { name: "Open", detail: "since Monday" } }]}
        testId="t"
      />,
    );
    const detail = screen.getByText("since Monday");
    expect(detail.className).toContain("text-muted-foreground");
    expect(detail.previousElementSibling?.textContent).toBe("Open");
  });

  test("badgeDetailField draws nothing when the row has no detail", () => {
    render(
      <DataTable
        columns={[{ ...NAME_COLUMN, display: "badge", badgeDetailField: "detail" }]}
        rows={[{ id: "r1", values: { name: "Open" } }]}
        testId="t"
      />,
    );
    expect(screen.getByTestId("cell-r1-name").textContent).toBe("Open");
  });

  test("the info and violet tones draw blue and violet pills", () => {
    render(
      <DataTable
        columns={[{ ...NAME_COLUMN, display: "badge", badgeToneField: "tone" }]}
        rows={[
          { id: "r1", values: { name: "Blue", tone: "info" } },
          { id: "r2", values: { name: "Purple", tone: "violet" } },
        ]}
        testId="t"
      />,
    );
    const pillOf = (id: string) =>
      screen.getByTestId(`cell-${id}-name`).querySelector("[data-status-dot]")?.parentElement;
    expect(pillOf("r1")?.className).toContain("text-status-active");
    expect(pillOf("r2")?.className).toContain("text-status-violet");
  });

  test("an image column draws an http(s) URL value as a thumbnail", () => {
    render(
      <DataTable
        columns={[
          {
            field: "cover",
            label: "Cover",
            type: "text",
            sortable: false,
            renderer: { format: "image" },
            fileDisplay: { kind: "image" },
          },
        ]}
        rows={[
          { id: "r1", values: { cover: "https://cdn.example.com/a.png" } },
          { id: "r2", values: { cover: "javascript:alert(1)" } },
        ]}
        testId="t"
      />,
    );
    const img = screen.getByTestId("cell-r1-cover").querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://cdn.example.com/a.png");
    expect(screen.getByTestId("cell-r2-cover").querySelector("img[src^='javascript']")).toBeNull();
  });

  test("an image column draws a same-origin file link as a thumbnail", () => {
    render(
      <DataTable
        columns={[
          {
            field: "cover",
            label: "Cover",
            type: "text",
            sortable: false,
            renderer: { format: "image" },
            fileDisplay: { kind: "image" },
          },
        ]}
        rows={[{ id: "r1", values: { cover: "/api/files/link/abc" } }]}
        testId="t"
      />,
    );
    const img = screen.getByTestId("cell-r1-cover").querySelector("img");
    expect(img?.getAttribute("src")).toBe("/api/files/link/abc");
  });

  test("an image column does not load a non-file same-origin path", () => {
    render(
      <DataTable
        columns={[
          {
            field: "cover",
            label: "Cover",
            type: "text",
            sortable: false,
            renderer: { format: "image" },
            fileDisplay: { kind: "image" },
          },
        ]}
        rows={[{ id: "r1", values: { cover: "/api/auth/logout" } }]}
        testId="t"
      />,
    );
    expect(screen.getByTestId("cell-r1-cover").querySelector("img")).toBeNull();
  });

  test("a column with only an image renderer keeps its header text for screen readers only", () => {
    render(
      <DataTable
        columns={[
          {
            field: "cover",
            label: "Cover",
            type: "text",
            sortable: false,
            renderer: { format: "image" },
          },
        ]}
        rows={[{ id: "r1", values: { cover: "https://cdn.example.com/a.png" } }]}
        testId="t"
      />,
    );
    const header = screen.getByRole("columnheader", { name: "Cover" });
    expect(header.querySelector(".sr-only")?.textContent).toBe("Cover");
  });

  test("an image column keeps its header text for screen readers only", () => {
    render(
      <DataTable
        columns={[
          NAME_COLUMN,
          {
            field: "cover",
            label: "Cover",
            type: "text",
            sortable: false,
            renderer: { format: "image" },
            fileDisplay: { kind: "image" },
          },
        ]}
        rows={[{ id: "r1", values: { name: "Pump", cover: "https://cdn.example.com/a.png" } }]}
        testId="t"
      />,
    );
    const header = screen.getByRole("columnheader", { name: "Cover" });
    expect(header.querySelector(".sr-only")?.textContent).toBe("Cover");
    expect(screen.getByRole("columnheader", { name: "Name" }).querySelector(".sr-only")).toBeNull();
  });
});
