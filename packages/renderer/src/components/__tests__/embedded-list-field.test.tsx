// An embedded list field between the form and the EmbeddedListInput primitive: which columns, totals
// and issues the primitive gets, and which rows its callbacks report back.

import { describe, expect, test } from "bun:test";
import { act } from "@testing-library/react";
import type { EmbeddedListCellViewModel, FieldIssue } from "../../headless/index.ts";
import {
  REFERENCE_COMBOBOX_LIMIT,
  REFERENCE_LIST_LOOKUP_LIMIT,
} from "../../hooks/reference-limits.ts";
import type { EmbeddedListInputProps } from "../../primitives.tsx";
import { createMockDispatcher } from "../../testing.ts";
import { type FieldOverrides, showField, viewField } from "./_render-field-stage.tsx";

const PRODUCT_LIST = "invoices:query:product:list";
const product: EmbeddedListCellViewModel = {
  field: "product",
  label: "Product",
  type: "reference",
  required: true,
  refEntity: "product",
  refFeature: "invoices",
  refLabelField: "name",
};
const unit: EmbeddedListCellViewModel = {
  field: "unit",
  label: "Unit",
  type: "select",
  required: true,
  options: ["pcs", "hours", "kg"],
};
const quantity: EmbeddedListCellViewModel = {
  field: "quantity",
  label: "Qty",
  type: "number",
  required: true,
};
const unitPrice: EmbeddedListCellViewModel = {
  field: "unitPrice",
  label: "Unit Price",
  type: "money",
  required: true,
};
const amount: EmbeddedListCellViewModel = {
  field: "amount",
  label: "Amount",
  type: "money",
  required: false,
};

const pcsRow = { product: "p1", unit: "pcs", quantity: 1, unitPrice: 100, amount: 100 };

const numberCell = (
  field: string,
  extra: Partial<EmbeddedListCellViewModel> = {},
): EmbeddedListCellViewModel => ({
  field,
  label: field,
  type: "number",
  required: false,
  ...extra,
});

type ListQuery = {
  readonly limit: number;
  readonly filters?: readonly { readonly field: string; readonly value: readonly string[] }[];
};

const isListQuery = (payload: unknown): payload is ListQuery =>
  typeof payload === "object" && payload !== null && "limit" in payload;

/** `Product 1` … under the ids `p-001` …, answered like the entity list handler does. */
const products = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `p-${String(index + 1).padStart(3, "0")}`,
    name: `Product ${index + 1}`,
  }));

const dispatcherWith = (rows: ReturnType<typeof products>) =>
  createMockDispatcher({
    query: (type, payload) => {
      if (type !== PRODUCT_LIST || !isListQuery(payload))
        return { isSuccess: true, data: { rows: [] } };
      if (payload.limit > REFERENCE_LIST_LOOKUP_LIMIT) {
        const error = {
          code: "validation_failed",
          httpStatus: 422,
          i18nKey: "x",
          message: "limit",
        };
        return { isSuccess: false, error };
      }
      const ids = payload.filters?.find((filter) => filter.field === "id")?.value;
      const matching = rows.filter((row) => ids?.includes(row.id) ?? true);
      return { isSuccess: true, data: { rows: matching.slice(0, payload.limit) } };
    },
  });

type ListSetup = {
  readonly issues?: Readonly<Record<string, readonly FieldIssue[]>>;
  readonly productCount?: number;
};

const linesField = (value: unknown, overrides: FieldOverrides = {}) =>
  viewField({
    field: "lines",
    type: "embedded",
    value,
    embeddedListCells: [product, unit, quantity, unitPrice, amount],
    embeddedListDerived: { amount: { op: "multiply", from: ["quantity", "unitPrice"] } },
    embeddedListTotals: ["amount"],
    embeddedListMinItems: 1,
    embeddedListMaxItems: 5,
    ...overrides,
  });

/** Mounts invoice lines; the columns are product, unit, quantity, unitPrice and amount. */
async function showLines(value: unknown, overrides: FieldOverrides = {}, setup: ListSetup = {}) {
  const shown = showField(linesField(value, overrides), {
    featureName: "invoices",
    allIssues: setup.issues,
    dispatcher: dispatcherWith(products(setup.productCount ?? 0)),
  });
  const settle = (use: () => void = () => {}) => act(async () => use());
  await settle();
  const list = (): EmbeddedListInputProps => {
    const last = shown.embeddedLists.at(-1);
    if (last === undefined) throw new Error("no embedded list was drawn");
    return last;
  };
  return {
    ...shown,
    list,
    settle,
    column: (field: string) => list().columns.find((candidate) => candidate.field === field),
    /** Uses the list like the primitive does and returns the rows the field then reports. */
    use: async (operate: (input: EmbeddedListInputProps) => void) => {
      await settle(() => operate(list()));
      return shown.changes.at(-1);
    },
    paste: async (rowIndex: number, columnIndex: number, cells: string[][]) => {
      await settle(() => list().onPasteCells?.(rowIndex, columnIndex, cells));
      return shown.changes.at(-1);
    },
  };
}

describe("a cell change recomputes the derived cells of its row", () => {
  // 2.5 * 923 = 2307.5 is no storable minor-unit amount: the preview shows the rounded value,
  // like the server persists it.
  test.each([
    ["a whole amount", 500, 4, 2000],
    ["a fractional money amount is rounded", 923, 2.5, 2308],
  ])("%s", async (_name, price, newQuantity, expected) => {
    const row = { ...pcsRow, quantity: 2, unitPrice: price, amount: 2 * price };
    const { use } = await showLines([row]);
    expect(await use((list) => list.onCellChange(0, "quantity", newQuantity))).toEqual([
      { ...row, quantity: newQuantity, amount: expected },
    ]);
  });

  // net is listed before gross, so gross reads the fresh net, like on the server.
  test("a chain resolves in declaration order", async () => {
    const { use } = await showLines([{ qty: 2, price: 3, tax: 1, net: 6, gross: 7 }], {
      embeddedListCells: ["qty", "price", "tax", "net", "gross"].map((field) => numberCell(field)),
      embeddedListDerived: {
        net: { op: "multiply", from: ["qty", "price"] },
        gross: { op: "sum", from: ["net", "tax"] },
      },
    });
    const changed = await use((list) => list.onCellChange(0, "qty", 4));
    expect(changed).toEqual([{ qty: 4, price: 3, tax: 1, net: 12, gross: 13 }]);
  });
});

describe("cells that depend on their row", () => {
  const isNotOk = { field: "result", eq: "not_ok" };
  const isMeasurement = { field: "kind", eq: "measurement" };
  const embeddedListCells: readonly EmbeddedListCellViewModel[] = [
    { field: "kind", label: "Kind", type: "text", required: true },
    numberCell("measured", { visibleWhen: isMeasurement }),
    { ...unit, field: "result", required: false, options: ["ok", "not_ok"] },
    {
      field: "finding",
      label: "Finding",
      type: "text",
      required: false,
      visibleWhen: isNotOk,
      requiredWhen: isNotOk,
    },
  ];

  test("hidden, required and derived are evaluated per row", async () => {
    const { column } = await showLines([{ kind: "check" }], {
      embeddedListCells,
      embeddedListDerived: {
        result: {
          op: "inRange",
          from: ["measured", "min", "max"],
          inside: "ok",
          outside: "not_ok",
          when: isMeasurement,
        },
      },
    });
    expect(column("measured")?.isHiddenInRow?.({ kind: "check" })).toBe(true);
    expect(column("measured")?.isHiddenInRow?.({ kind: "measurement" })).toBe(false);
    expect(column("finding")?.isHiddenInRow?.({ result: "ok" })).toBe(true);
    expect(column("finding")?.isRequiredInRow?.({ result: "not_ok" })).toBe(true);
    expect(column("finding")?.isRequiredInRow?.({ result: "ok" })).toBe(false);
    expect(column("result")?.isDerivedInRow?.({ kind: "measurement" })).toBe(true);
    expect(column("result")?.isDerivedInRow?.({ kind: "check" })).toBe(false);
  });

  test("a hidden cell keeps its value when another cell changes", async () => {
    const row = { kind: "check", result: "ok", finding: "old note" };
    const { use } = await showLines([row], { embeddedListCells, embeddedListDerived: undefined });
    expect(await use((list) => list.onCellChange(0, "result", "ok"))).toEqual([row]);
  });
});

describe("row operations", () => {
  const first = pcsRow;
  const second = { product: "p2", unit: "hours", quantity: 2, unitPrice: 200, amount: 400 };
  const emptyRow = { amount: undefined };

  // undefined: an index out of range reports nothing.
  test.each<[string, (list: EmbeddedListInputProps) => void, unknown[] | undefined]>([
    ["add appends an empty row", (list) => list.onAddRow(), [first, second, emptyRow]],
    ["remove drops the row", (list) => list.onRemoveRow(0), [second]],
    ["duplicate copies below the row", (list) => list.onDuplicateRow(0), [first, first, second]],
    ["duplicate out of range", (list) => list.onDuplicateRow(99), undefined],
    ["move swaps the rows", (list) => list.onMoveRow(1, 0), [second, first]],
    ["move out of range", (list) => list.onMoveRow(0, 5), undefined],
  ])("%s", async (_name, operate, expected) => {
    const rows = [first, second];
    const { use, changes } = await showLines(rows);
    expect(await use(operate)).toEqual(expected);
    expect(changes).toHaveLength(expected === undefined ? 0 : 1);
    expect(rows).toEqual([
      { product: "p1", unit: "pcs", quantity: 1, unitPrice: 100, amount: 100 },
      { product: "p2", unit: "hours", quantity: 2, unitPrice: 200, amount: 400 },
    ]);
  });
});

describe("pasting cells", () => {
  const listIssue = (code: string) => ({
    path: "lines",
    code,
    i18nKey: `kumiko.field.embedded-list.${code}.one`,
    params: { count: 1 },
  });

  test("each column takes its own type, derived cells follow", async () => {
    const { paste } = await showLines([pcsRow]);
    expect(await paste(0, 1, [["hours", "3", "12,50"]])).toEqual([
      { product: "p1", unit: "hours", quantity: 3, unitPrice: 1250, amount: 3750 },
    ]);
  });

  // JPY has no decimals, a fixed factor 100 would turn 1234 into 123400. Replacing only the comma
  // of "1.234,56" gives NaN and clears the cell.
  test.each([
    ["JPY", "1234", 1234],
    [undefined, "1.234,56", 123456],
    [undefined, "1,234.56", 123456],
  ])("money in %s: %s", async (embeddedListCurrency, pasted, minorUnits) => {
    const row = { ...pcsRow, unitPrice: 0, amount: 0 };
    const { paste } = await showLines([row], { embeddedListCurrency });
    expect(await paste(0, 3, [[pasted]])).toMatchObject([{ unitPrice: minorUnits }]);
  });

  test("rows beyond maxItems are dropped and counted", async () => {
    const { paste, list } = await showLines([pcsRow], { embeddedListMaxItems: 2 });
    const threeRows = ["1", "2", "3"].map((text) => [text, `${text}00`]);
    expect(await paste(0, 2, threeRows)).toHaveLength(2);
    expect(list().listIssues).toEqual([listIssue("paste-rows-truncated")]);
  });

  test.each([
    ["a select value without an option", 1, "not-a-unit"],
    ["unreadable money", 3, "not-a-number"],
  ])("%s leaves the cell as it is and is reported", async (_name, at, pasted) => {
    const { paste, list } = await showLines([pcsRow]);
    expect(await paste(0, at, [[pasted]])).toEqual([pcsRow]);
    expect(list().listIssues).toEqual([listIssue("paste-cells-unmatched")]);
  });

  test("a read-only cell is never written", async () => {
    const { paste } = await showLines([pcsRow], {
      embeddedListCells: [{ ...quantity, readOnly: true }, unitPrice],
      embeddedListDerived: undefined,
      embeddedListTotals: undefined,
    });
    const pasted = await paste(0, 0, [["9", "5,00"]]);
    expect(pasted).toMatchObject([{ quantity: 1, unitPrice: 500 }]);
  });

  test("fixedRows: a paste past the last row appends none", async () => {
    const { paste } = await showLines([pcsRow], { embeddedListFixedRows: true });
    const pasted = await paste(0, 2, [
      ["2", "200"],
      ["3", "300"],
    ]);
    expect(pasted).toHaveLength(1);
    expect(pasted).toMatchObject([{ quantity: 2 }]);
  });
});

describe("issues reach the cell or the list they belong to", () => {
  const badAmount = { path: "lines.0.amount", code: "custom", i18nKey: "Bad amount" };
  const tooFew = { path: "lines", code: "custom", i18nKey: "Too few lines" };

  test("lines.0.amount is an issue of that cell only", async () => {
    const issues = { "lines.0.amount": [badAmount] };
    const { list } = await showLines([pcsRow], {}, { issues });
    expect(list().cellIssues?.["0.amount"]).toEqual([badAmount]);
    expect(list().rowIssues ?? {}).toEqual({});
    expect(list().listIssues ?? []).toEqual([]);
  });

  test("lines is an issue of the list", async () => {
    const { list } = await showLines([], {}, { issues: { lines: [tooFew] } });
    expect(list().listIssues).toEqual([tooFew]);
  });
});

describe("columns and totals", () => {
  test("readOnly, display and fixedRows are passed on", async () => {
    const { list, column } = await showLines([pcsRow], {
      embeddedListFixedRows: true,
      embeddedListCells: [
        { ...unit, display: "radio" },
        { ...quantity, readOnly: true },
      ],
      embeddedListDerived: undefined,
      embeddedListTotals: undefined,
    });
    expect(list().fixedRows).toBe(true);
    expect(column("unit")?.display).toBe("radio");
    expect(column("quantity")?.readOnly).toBe(true);
    expect(column("unit")?.readOnly).toBeUndefined();
  });

  test("a labelled total sums its columns, a plain one keeps the label of its column", async () => {
    const rows = [
      { amount: 10000, vatAmount: 1900 },
      { amount: 5000, vatAmount: 950 },
    ];
    const label = "kumiko.actionForm.success";
    const { list } = await showLines(rows, {
      embeddedListCells: [amount, { ...amount, field: "vatAmount", label: "VAT amount" }],
      embeddedListDerived: {},
      embeddedListTotals: ["amount", { label, from: ["amount", "vatAmount"] }],
    });
    expect(list().totals).toEqual([
      { field: "amount", label: "Amount", value: 15000 },
      { field: `amount+vatAmount:${label}`, label: "Done.", value: 17850, money: true },
    ]);
  });

  // Editable limits stay their own rows so phone users can still fill them.
  test.each([
    ["read-only limits fold into the hint of the value", true, { min: "min", max: "max" }, true],
    ["editable limits stay their own rows", undefined, undefined, undefined],
  ])("measurement card: %s", async (_name, readOnly, cardLimits, hiddenInCard) => {
    const { column } = await showLines([{ measured: 5, min: 1, max: 9 }], {
      embeddedListCells: [
        numberCell("measured"),
        numberCell("min", { readOnly }),
        numberCell("max", { readOnly }),
        { field: "ok", label: "OK", type: "text", required: false },
      ],
      embeddedListDerived: {
        ok: { op: "inRange", from: ["measured", "min", "max"], inside: "ok", outside: "not_ok" },
      },
      embeddedListTotals: undefined,
    });
    expect(column("measured")?.cardLimits).toEqual(cardLimits);
    expect(column("min")?.hiddenInCard).toBe(hiddenInCard);
    expect(column("max")?.hiddenInCard).toBe(hiddenInCard);
    expect(column("ok")?.cardAttachedTo).toBe("measured");
  });
});

describe("reference cells", () => {
  const rowsFor = (count: number) => products(count).map(({ id }) => ({ ...pcsRow, product: id }));

  test("the options are the referenced records", async () => {
    const { column } = await showLines([], {}, { productCount: 1 });
    expect(column("product")?.referenceOptions).toEqual([{ value: "p-001", label: "Product 1" }]);
  });

  test("more stored references than one lookup may ask for still resolve", async () => {
    const productCount = REFERENCE_LIST_LOOKUP_LIMIT + 1;
    const lines = rowsFor(productCount);
    const { column } = await showLines(lines, { embeddedListMaxItems: 500 }, { productCount });
    const label = { value: "p-150", label: "Product 150" };
    expect(column("product")?.referenceOptions).toContainEqual(label);
  });

  test("a stored reference beyond the first page of options keeps its label", async () => {
    const productCount = REFERENCE_COMBOBOX_LIMIT + 10;
    const { column } = await showLines(rowsFor(productCount).slice(-1), {}, { productCount });
    expect(column("product")?.referenceOptions).toContainEqual({
      value: `p-${String(productCount).padStart(3, "0")}`,
      label: `Product ${productCount}`,
    });
  });

  test("dropping the reference column between renders keeps the hook order", async () => {
    const { update, list, settle } = await showLines([]);
    const withoutReference = linesField([], { embeddedListCells: [unit, quantity] });
    expect(() => update(withoutReference)).not.toThrow();
    await settle();
    expect(list().columns.map((column) => column.type)).toEqual(["select", "number"]);
  });
});
