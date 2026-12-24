// What a list cell shows: values by field type, the format specs of a column and registered
// column renderers. Projection and related lists hand RenderList text-typed pseudo fields and the
// same columns, so the format cases here hold for them too.

import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import { type ColumnRendererProps, ColumnRenderersProvider } from "../../index.ts";
import { cellOf, type ListOptions, mountList } from "./_render-list-stage.tsx";
import { screen } from "./test-utils.tsx";

type Column = Exclude<ListOptions["columns"], undefined>[number];
type Renderer = Extract<Column, { readonly field: string }>["renderer"];

/** The cell of a one-column list with one record. */
function mountCell(type: string, value: unknown, renderer?: Renderer, options?: ListOptions) {
  mountList({
    fields: { value: { type } },
    columns: [renderer === undefined ? "value" : { field: "value", renderer }],
    rows: [{ id: "r1", value }],
    ...options,
  });
  return cellOf("r1", "value");
}

test("every record gets a row with formatted values", () => {
  mountList({
    fields: {
      title: { type: "text" },
      isUrgent: { type: "boolean" },
      priority: { type: "number" },
    },
    columns: [
      "title",
      "isUrgent",
      { field: "priority", renderer: { format: "priority", prefix: "P" } },
    ],
    rows: [
      { id: "r1", title: "Alpha", isUrgent: true, priority: 3 },
      { id: "r2", title: "Beta", isUrgent: false, priority: 1 },
    ],
  });
  expect(cellOf("r1", "title").textContent).toBe("Alpha");
  expect(cellOf("r1", "isUrgent").textContent).toBe("Yes");
  expect(cellOf("r1", "priority").textContent).toBe("P3");
  // The dash is what everybody sees, the No is for screen readers.
  expect(cellOf("r2", "isUrgent").textContent).toBe("—No");
  expect(cellOf("r2", "priority").textContent).toBe("P1");
});

test("an empty plain cell and an empty reference cell are both blank", () => {
  mountList({
    fields: { name: { type: "text" }, owner: { type: "reference", entity: "owner" } },
    rows: [{ id: "r1", name: null, owner: null }],
  });
  expect(cellOf("r1", "name").textContent).toBe("");
  expect(cellOf("r1", "owner").textContent).toBe("");
});

test("a multiSelect value gets one pill per picked option, like a select value", () => {
  mountList({
    fields: {
      role: { type: "select", options: ["admin", "viewer"] },
      labels: { type: "multiSelect", options: ["hot-lead", "vip"] },
    },
    rows: [{ id: "r1", role: "admin", labels: ["hot-lead", "vip"] }],
  });
  const pillsOf = (field: string) =>
    Array.from(cellOf("r1", field).querySelectorAll("[data-slot='badge']"));
  expect(pillsOf("role")).toHaveLength(1);
  expect(pillsOf("labels").map((pill) => pill.textContent)).toEqual(["Hot lead", "Vip"]);
});

describe("format boolean", () => {
  const boolean = { format: "boolean" } as const;
  const labelled = { ...boolean, trueLabel: "Active", falseLabel: "Off" } as const;

  test.each([
    ["text", true, boolean, "Yes"],
    ["text", false, boolean, "—No"],
    ["text", null, boolean, ""],
    ["boolean", true, undefined, "Yes"],
    ["boolean", false, undefined, "—No"],
  ] as const)("a %s column with %p, renderer %p: %p", (type, value, renderer, shown) => {
    expect(mountCell(type, value, renderer).textContent).toBe(shown);
  });

  test.each([
    ["with tones a status pill", { ...labelled, trueTone: "ok", falseTone: "bad" }, true],
    ["without tones plain text", labelled, false],
  ] as const)("an own label is %s", (_name, renderer, isPill) => {
    const cell = mountCell("boolean", true, renderer);
    expect(cell.textContent).toContain("Active");
    expect(cell.querySelector('[class*="status-ok"]') !== null).toBe(isPill);
  });
});

describe("formats follow the app locale", () => {
  const m2 = { format: "unit", unit: "m2" } as const;
  const optionalLocale: string | undefined = undefined;

  test.each([
    ["a unit", "de-DE", 72.5, m2, "72,5 m²"],
    ["a unit", "en-US", 72.5, m2, "72.5 m²"],
    ["the locale of the column first", "de-DE", 72.5, { ...m2, locale: "en-US" }, "72.5 m²"],
    ["an undefined column locale", "de-DE", 72.5, { ...m2, locale: optionalLocale }, "72,5 m²"],
    ["a plain number", "de-DE", 1234.5, undefined, "1.234,5"],
    ["a plain number", "en-US", 1234.5, undefined, "1,234.5"],
  ])("%s in %s", (_name, locale, value, renderer, shown) => {
    expect(mountCell("number", value, renderer, { locale }).textContent).toBe(shown);
  });

  const keyPrefix = "contact:entity:contact:field:status:option:";
  const texts = {
    de: { [`${keyPrefix}active`]: "Aktiv" },
    en: { [`${keyPrefix}active`]: "Active" },
  };

  test.each([
    ["de", "active", "Aktiv"],
    ["en", "active", "Active"],
    ["de", "archived", "archived"],
  ])("an enum option in %s: %s shows %s", (locale, value, shown) => {
    const cell = mountCell("text", value, { format: "enumOption", keyPrefix }, { locale, texts });
    expect(cell.textContent).toBe(shown);
  });
});

test("format currency shows the amount with its symbol", () => {
  const euro = { format: "currency", currency: "EUR", locale: "de-DE" } as const;
  expect(mountCell("text", "4200", euro).textContent).toBe("42,00\u00a0€");
});

const ColorSwatch = ({ value, row, column }: ColumnRendererProps) => (
  <span data-testid="swatch">{`${column.field}=${value} of ${row["title"]}`}</span>
);

describe("a registered column renderer", () => {
  let warn: Mock<typeof console.warn>;
  beforeEach(() => {
    warn = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
  });

  const mountColor = (component: string) =>
    mountList({
      fields: { title: { type: "text" }, color: { type: "text" } },
      columns: ["title", { field: "color", renderer: { react: { __component: component } } }],
      rows: [{ id: "r1", title: "Alpha", color: "#abcdef" }],
      around: (list) => (
        <ColumnRenderersProvider value={{ ColorSwatch }}>{list}</ColumnRenderersProvider>
      ),
    });

  test("is mounted with value, row and column", () => {
    mountColor("ColorSwatch");
    expect(screen.getByTestId("swatch").textContent).toBe("color=#abcdef of Alpha");
  });

  test("without a registration the raw value shows and the console names the renderer", () => {
    mountColor("MissingRenderer");
    expect(cellOf("r1", "color").textContent).toBe("#abcdef");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('columnRenderer "MissingRenderer" not registered'),
    );
  });
});
