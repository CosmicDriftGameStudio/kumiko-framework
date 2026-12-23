import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { createStaticLocaleResolver, LocaleProvider } from "../../../index.ts";
import { atViewportWidth } from "../../__tests__/test-utils.tsx";
import { defaultPrimitives } from "../index.tsx";

const { DataTable } = defaultPrimitives;
type TableProps = ComponentProps<typeof DataTable>;
type Column = TableProps["columns"][number];
type Values = TableProps["rows"][number]["values"];

function textColumn(field: string, label: string, extra: Partial<Column> = {}): Column {
  return { field, label, type: "text", sortable: false, ...extra };
}

function table(columns: readonly Column[], values: Values) {
  return <DataTable columns={columns} rows={[{ id: "r1", values }]} testId="t" />;
}

function renderTranslated(
  translate: (key: string) => string,
  columns: readonly Column[],
  values: Values,
): void {
  const resolver = { ...createStaticLocaleResolver(), translate };
  render(<LocaleProvider resolver={resolver}>{table(columns, values)}</LocaleProvider>);
}

const pillIn = (testId: string) =>
  screen.getByTestId(testId).querySelector("[data-status-dot]")?.parentElement;

describe("DataTable format cells", () => {
  test("enumOption with tones draws the translated label as a toned pill", () => {
    const renderer = { format: "enumOption", keyPrefix: "s.", tones: { failed: "bad" } } as const;
    renderTranslated(
      (key) => (key === "s.failed" ? "Broken" : key),
      [textColumn("status", "Status", { renderer })],
      { status: "failed" },
    );

    expect(pillIn("cell-r1-status")?.className).toContain("text-status-bad");
    expect(screen.getByTestId("cell-r1-status").textContent).toBe("Broken");
  });

  test("enumOption with the accent tone draws a primary-colored pill", () => {
    const renderer = {
      format: "enumOption",
      keyPrefix: "s.",
      tones: { running: "accent" },
    } as const;
    render(table([textColumn("status", "Status", { renderer })], { status: "running" }));

    expect(pillIn("cell-r1-status")?.className).toContain("text-primary");
  });

  test("chips draws one pill per entry and copyable adds a copy button", () => {
    const columns = [
      textColumn("apps", "Apps", { renderer: { format: "chips" } }),
      textColumn("key", "Key", { copyable: true }),
    ];
    render(table(columns, { apps: ["Shop", "Blog"], key: "abc-123" }));

    screen.getByText("Shop");
    screen.getByText("Blog");
    screen.getByTestId("cell-copy-r1-key");
    expect(screen.queryByTestId("cell-copy-r1-apps")).toBeNull();
  });

  test("a formatted cell with a link renders the text as a link", () => {
    const column = textColumn("message", "Result", {
      renderer: { format: "i18nText" },
      linkFor: () => ({ href: "/fix", onPress: () => {} }),
    });
    render(table([column], { message: "Login rejected" }));

    const link = screen.getByTestId("cell-r1-message").querySelector("a");
    expect(link?.getAttribute("href")).toBe("/fix");
    expect(link?.textContent).toBe("Login rejected");
  });
});

describe("DataTable timestamp emptyLabel", () => {
  const translate = (key: string) => (key === "app.never" ? "noch nie" : key);

  function lastSeenColumn(emptyLabel: boolean): Column {
    const renderer = {
      format: "timestamp",
      ...(emptyLabel && { emptyLabel: "app.never" }),
    } as const;
    return textColumn("lastSeenAt", "Last seen", { renderer });
  }

  function renderCell(emptyLabel: boolean) {
    renderTranslated(translate, [lastSeenColumn(emptyLabel)], { lastSeenAt: null });
    return screen.getByTestId("cell-r1-lastSeenAt");
  }

  test("an empty cell shows the translated emptyLabel", () => {
    expect(renderCell(true).textContent).toBe("noch nie");
  });

  test("without emptyLabel the cell keeps its placeholder", () => {
    expect(renderCell(false).textContent).not.toBe("noch nie");
  });

  test("the narrow card keeps the emptyLabel line instead of dropping the blank meta value", () => {
    atViewportWidth(500, () => {
      renderTranslated(translate, [textColumn("name", "Name"), lastSeenColumn(true)], {
        name: "Laptop",
        lastSeenAt: null,
      });
      expect(screen.getByTestId("row-r1").textContent).toContain("noch nie");
    });
  });
});
