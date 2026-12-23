// EmbeddedListField Tests — RTL + happy-dom, style follows
// render-field-app-locale.test.tsx: mount under real Locale/Dispatcher/
// Primitives providers, capture the props the (mocked) EmbeddedListInput
// primitive receives, then invoke its callbacks the way the real
// primitive would (a user clicking/typing) and assert the resulting
// onChange call.

import { describe, expect, test } from "bun:test";
import { act, render, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Dispatcher, EditFieldViewModel, FieldIssue } from "../../headless/index.ts";
import {
  REFERENCE_COMBOBOX_LIMIT,
  REFERENCE_LIST_LOOKUP_LIMIT,
} from "../../hooks/reference-limits.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type CorePrimitives,
  type EmbeddedListInputProps,
  PrimitivesProvider,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import { EmbeddedListField } from "../embedded-list-field.tsx";
import { RenderField, type RenderFieldProps } from "../render-field.tsx";

let captured: EmbeddedListInputProps | undefined;
const captureEmbeddedListInput: ComponentType<EmbeddedListInputProps> = (props) => {
  captured = {
    ...props,
    onCellChange: (...args) => act(() => props.onCellChange(...args)),
    onAddRow: () => act(() => props.onAddRow()),
    onRemoveRow: (rowIndex) => act(() => props.onRemoveRow(rowIndex)),
    onDuplicateRow: (rowIndex) => act(() => props.onDuplicateRow(rowIndex)),
    onMoveRow: (fromIndex, toIndex) => act(() => props.onMoveRow(fromIndex, toIndex)),
    ...(props.onPasteCells !== undefined && {
      onPasteCells: (...args: Parameters<NonNullable<EmbeddedListInputProps["onPasteCells"]>>) =>
        act(() => props.onPasteCells?.(...args)),
    }),
  };
  return null;
};
const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

function testPrimitives(): CorePrimitives {
  return createStubPrimitives({
    Button: noop,
    Banner: noop,
    Field: passChildren,
    Input: noop,
    EmbeddedListInput: captureEmbeddedListInput,
    DataTable: noop,
    Form: passChildren,
    Section: passChildren,
    Card: passChildren,
    Grid: passChildren,
    GridCell: passChildren,
    Text: passChildren,
    Heading: noop,
    Dialog: noop,
    Modal: noop,
    Lightbox: noop,
    ConfigSourceBadge: noop,
    ConfigCascadeView: noop,
    Link: noop,
  });
}

type ProductRow = { readonly id: string; readonly name: string };

// Mirrors the entity list handler: an `id in` filter narrows, `limit` caps the page.
function productPage(productRows: readonly ProductRow[], payload: unknown): readonly ProductRow[] {
  const { limit, filters } = payload as {
    readonly limit: number;
    readonly filters?: readonly { field: string; op: string; value: readonly string[] }[];
  };
  const idFilter = filters?.find((filter) => filter.field === "id" && filter.op === "in");
  const matching =
    idFilter === undefined
      ? productRows
      : productRows.filter((row) => idFilter.value.includes(row.id));
  return matching.slice(0, limit);
}

function stubDispatcher(productRows: readonly ProductRow[] = []): Dispatcher {
  return createMockDispatcher({
    query: async (type: string, payload: unknown) => {
      if (type === "invoices:query:product:list") {
        // The real list handler validates `limit` with `.max(MAX_LIST_LIMIT)`.
        if ((payload as { limit: number }).limit > REFERENCE_LIST_LOOKUP_LIMIT) {
          return {
            isSuccess: false,
            error: { code: "validation_failed", httpStatus: 422, i18nKey: "x", message: "limit" },
          };
        }
        return { isSuccess: true, data: { rows: productPage(productRows, payload) } };
      }
      return { isSuccess: true, data: { rows: [] } };
    },
  });
}

function invoiceLinesField(overrides: Partial<EditFieldViewModel> = {}): EditFieldViewModel {
  return {
    field: "lines",
    label: "Lines",
    type: "embedded",
    value: [],
    visible: true,
    readOnly: false,
    required: true,
    embeddedListCells: [
      {
        field: "product",
        label: "Product",
        type: "reference",
        required: true,
        refEntity: "product",
        refFeature: "invoices",
        refLabelField: "name",
      },
      {
        field: "unit",
        label: "Unit",
        type: "select",
        required: true,
        options: ["pcs", "hours", "kg"],
      },
      { field: "quantity", label: "Qty", type: "number", required: true },
      { field: "unitPrice", label: "Unit Price", type: "money", required: true },
      { field: "amount", label: "Amount", type: "money", required: false },
    ],
    embeddedListDerived: { amount: { op: "multiply", from: ["quantity", "unitPrice"] } },
    embeddedListTotals: ["amount"],
    embeddedListMinItems: 1,
    embeddedListMaxItems: 5,
    ...overrides,
  };
}

type ProvidersProps = { readonly children: ReactNode; readonly dispatcher?: Dispatcher };

function Providers({ children, dispatcher = stubDispatcher() }: ProvidersProps) {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <PrimitivesProvider value={testPrimitives()}>{children}</PrimitivesProvider>
      </DispatcherProvider>
    </LocaleProvider>
  );
}

function forgetCapture(): void {
  captured = undefined;
}

// Resolves to every value the field reported through onChange.
async function mount(
  field: EditFieldViewModel,
  options: {
    readonly issues?: Readonly<Record<string, readonly FieldIssue[]>>;
    readonly productRows?: readonly ProductRow[];
  } = {},
): Promise<unknown[]> {
  forgetCapture();
  const changes: unknown[] = [];
  render(
    <Providers dispatcher={stubDispatcher(options.productRows)}>
      <EmbeddedListField
        field={field}
        id="kumiko-edit-lines"
        onChange={(value) => changes.push(value)}
        allIssues={options.issues ?? {}}
        featureName="invoices"
      />
    </Providers>,
  );
  await act(async () => {});
  return changes;
}

type Row = Record<string, unknown>;

const lastRows = (changes: readonly unknown[]) => changes.at(-1) as readonly Row[];
const column = (field: string) => captured?.columns.find((c) => c.field === field);

const pcsRow = { product: "p1", unit: "pcs", quantity: 1, unitPrice: 100, amount: 100 };

const withoutFooter = { embeddedListDerived: undefined, embeddedListTotals: undefined };

describe("EmbeddedListField — cell change recomputes derived", () => {
  // 2.5 * 923 = 2307.5 is a fractional minor-unit amount the money target can't
  // store: the preview must show the rounded value, like the server persists it.
  test.each<[string, number, number, number]>([
    ["updates the cell and recomputes amount in the same row", 500, 4, 2000],
    ["shows the rounded preview for a fractional money amount", 923, 2.5, 2308],
  ])("changing quantity %s", async (_name, unitPrice, quantity, amount) => {
    const row = { ...pcsRow, quantity: 2, unitPrice, amount: 2 * unitPrice };
    const changes = await mount(invoiceLinesField({ value: [row] }));

    captured?.onCellChange(0, "quantity", quantity);

    expect(changes.at(-1)).toEqual([{ ...row, quantity, amount }]);
  });

  // The client preview uses the shared withDerivedCells, so a chain resolves in declaration
  // order exactly like the server: net is listed before gross, so gross reads the fresh net.
  test("chained derived cells recompute in declaration order, like the server", async () => {
    const changes = await mount(
      invoiceLinesField({
        value: [{ qty: 2, price: 3, tax: 1, net: 6, gross: 7 }],
        embeddedListCells: [
          { field: "qty", label: "Qty", type: "number", required: true },
          { field: "price", label: "Price", type: "number", required: true },
          { field: "tax", label: "Tax", type: "number", required: true },
          { field: "net", label: "Net", type: "number", required: false },
          { field: "gross", label: "Gross", type: "number", required: false },
        ],
        embeddedListDerived: {
          net: { op: "multiply", from: ["qty", "price"] },
          gross: { op: "sum", from: ["net", "tax"] },
        },
      }),
    );

    captured?.onCellChange(0, "qty", 4);

    expect(changes.at(-1)).toEqual([{ qty: 4, price: 3, tax: 1, net: 12, gross: 13 }]);
  });
});

describe("EmbeddedListField — per-row cell state", () => {
  const isNotOk = { field: "result", eq: "not_ok" } as const;
  const isMeasurement = { field: "kind", eq: "measurement" } as const;
  const checklist: EditFieldViewModel["embeddedListCells"] = [
    { field: "kind", label: "Kind", type: "text", required: true },
    {
      field: "measured",
      label: "Measured",
      type: "number",
      required: false,
      visibleWhen: isMeasurement,
    },
    {
      field: "result",
      label: "Result",
      type: "select",
      required: false,
      options: ["ok", "not_ok"],
    },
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
    await mount(
      invoiceLinesField({
        value: [{ kind: "check" }],
        embeddedListCells: checklist,
        embeddedListDerived: {
          result: {
            op: "inRange",
            from: ["measured", "min", "max"],
            inside: "ok",
            outside: "not_ok",
            when: isMeasurement,
          },
        },
      }),
    );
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
    const changes = await mount(
      invoiceLinesField({
        value: [row],
        embeddedListCells: checklist,
        embeddedListDerived: undefined,
      }),
    );

    captured?.onCellChange(0, "result", "ok");

    expect(changes.at(-1)).toEqual([{ kind: "check", result: "ok", finding: "old note" }]);
  });
});

describe("EmbeddedListField — row operations", () => {
  const first = pcsRow;
  const second = { product: "p2", unit: "hours", quantity: 2, unitPrice: 200, amount: 400 };
  const rows = [first, second];
  const untouched = structuredClone(rows);
  type Operate = (input: EmbeddedListInputProps | undefined) => void;

  test.each<[string, Operate, unknown[]]>([
    [
      "onAddRow appends an empty row with derived recomputed",
      (input) => input?.onAddRow(),
      [first, second, { amount: undefined }],
    ],
    ["onRemoveRow removes exactly the targeted row", (input) => input?.onRemoveRow(0), [second]],
    [
      "onDuplicateRow inserts a copy right after the source row",
      (input) => input?.onDuplicateRow(0),
      [first, first, second],
    ],
    ["onMoveRow moves an element, immutably", (input) => input?.onMoveRow(1, 0), [second, first]],
  ])("%s", async (_name, operate, expected) => {
    const changes = await mount(invoiceLinesField({ value: rows }));

    operate(captured);

    expect(changes.at(-1)).toEqual(expected);
    expect(rows).toEqual(untouched);
  });

  test.each<[string, Operate]>([
    ["onDuplicateRow with an out-of-range index", (input) => input?.onDuplicateRow(99)],
    ["onMoveRow with an out-of-range target index", (input) => input?.onMoveRow(0, 5)],
  ])("%s is a no-op", async (_name, operate) => {
    const changes = await mount(invoiceLinesField({ value: rows }));

    operate(captured);

    expect(changes).toEqual([]);
  });
});

// Columns in order: product, unit, quantity, unitPrice, amount.
describe("EmbeddedListField — paste coercion", () => {
  const threeRows = [
    ["1", "100"],
    ["2", "200"],
    ["3", "300"],
  ];
  const listIssue = (code: string) => ({
    path: "lines",
    code,
    i18nKey: `kumiko.field.embedded-list.${code}.one`,
    params: { count: 1 },
  });

  test("pastes number/money/select cells with correct coercion per column type", async () => {
    const changes = await mount(invoiceLinesField({ value: [pcsRow] }));

    captured?.onPasteCells?.(0, 1, [["hours", "3", "12,50"]]);

    expect(changes.at(-1)).toEqual([
      { product: "p1", unit: "hours", quantity: 3, unitPrice: 1250, amount: 3750 },
    ]);
  });

  // JPY has 0 decimals: a hardcoded ×100 in the paste path turned "1234" into 123400.
  // A naive `replace(",", ".")` turned a DE "1.234,56" into NaN and cleared the cell.
  test.each<[string, string | undefined, string, number]>([
    ["a zero-decimal currency (JPY) without a ×100", "JPY", "1234", 1234],
    ["a DE-locale value with a thousands separator", undefined, "1.234,56", 123456],
    ["an en-US value with a thousands separator", undefined, "1,234.56", 123456],
  ])("pastes a money cell: %s", async (_name, currency, pasted, unitPrice) => {
    const row = { ...pcsRow, unitPrice: 0, amount: 0 };
    const changes = await mount(
      invoiceLinesField({
        value: [row],
        ...(currency !== undefined && { embeddedListCurrency: currency }),
      }),
    );

    captured?.onPasteCells?.(0, 3, [[pasted]]);

    expect(lastRows(changes)[0]?.["unitPrice"]).toBe(unitPrice);
  });

  test("paste beyond maxItems appends up to the cap and reports the dropped-row count", async () => {
    const changes = await mount(invoiceLinesField({ value: [pcsRow], embeddedListMaxItems: 2 }));

    act(() => {
      captured?.onPasteCells?.(0, 2, threeRows);
    });

    expect(lastRows(changes).length).toBe(2);
    await waitFor(() => {
      expect(captured?.listIssues).toEqual([listIssue("paste-rows-truncated")]);
    });
  });

  test.each<[string, number, string]>([
    ["a select value with no matching option", 1, "not-a-unit"],
    ["an unparseable money value", 3, "not-a-number"],
  ])("%s leaves the cell unchanged and surfaces a listIssue", async (_name, at, pasted) => {
    const changes = await mount(invoiceLinesField({ value: [pcsRow] }));

    act(() => {
      captured?.onPasteCells?.(0, at, [[pasted]]);
    });

    expect(changes.at(-1)).toEqual([pcsRow]);
    await waitFor(() => {
      expect(captured?.listIssues).toEqual([listIssue("paste-cells-unmatched")]);
    });
  });
});

describe("EmbeddedListField — reference column populated via useQuery", () => {
  test("referenceOptions come from the product list query", async () => {
    await mount(invoiceLinesField({ value: [] }), {
      productRows: [{ id: "p1", name: "Widget A" }],
    });
    await waitFor(() => {
      expect(column("product")?.referenceOptions).toEqual([{ value: "p1", label: "Widget A" }]);
    });
  });
});

describe("EmbeddedListField — reference cell set changing in place", () => {
  test("dropping the reference cell between renders does not break the hook order", async () => {
    const withReference = invoiceLinesField({ value: [] });
    const withoutReference = invoiceLinesField({
      value: [],
      embeddedListCells: (withReference.embeddedListCells ?? []).filter(
        (c) => c.type !== "reference",
      ),
    });
    const dispatcher = stubDispatcher();
    const tree = (field: EditFieldViewModel) => (
      <Providers dispatcher={dispatcher}>
        <EmbeddedListField
          field={field}
          id="lines"
          onChange={() => {}}
          allIssues={{}}
          featureName="invoices"
        />
      </Providers>
    );
    const { rerender } = render(tree(withReference));
    await act(async () => {});
    expect(() => rerender(tree(withoutReference))).not.toThrow();
    await act(async () => {});
    expect(captured?.columns.some((c) => c.type === "reference")).toBe(false);
  });
});

const badAmount: FieldIssue = { path: "lines.0.amount", code: "custom", i18nKey: "Bad amount" };

describe("EmbeddedListField — issue grouping wiring", () => {
  test("a lines.0.amount issue is routed as a cellIssue at 0.amount", async () => {
    await mount(invoiceLinesField({ value: [pcsRow] }), {
      issues: { "lines.0.amount": [badAmount] },
    });
    expect(captured?.cellIssues?.["0.amount"]).toEqual([badAmount]);
    expect(captured?.rowIssues ?? {}).toEqual({});
    expect(captured?.listIssues ?? []).toEqual([]);
  });

  test("a lines-level issue is routed as a listIssue", async () => {
    const issue: FieldIssue = { path: "lines", code: "custom", i18nKey: "Too few lines" };
    await mount(invoiceLinesField({ value: [] }), { issues: { lines: [issue] } });
    expect(captured?.listIssues).toEqual([issue]);
  });
});

describe("RenderField — routes embedded-list fields to EmbeddedListField (plumbing)", () => {
  test("field.embeddedListCells set → RenderField mounts EmbeddedListField, allIssues propagate", async () => {
    forgetCapture();
    const allIssues: RenderFieldProps["allIssues"] = { "lines.0.amount": [badAmount] };
    render(
      <Providers>
        <RenderField
          field={invoiceLinesField({ value: [pcsRow] })}
          onChange={() => {}}
          allIssues={allIssues}
          featureName="invoices"
        />
      </Providers>,
    );
    await act(async () => {});
    expect(captured?.cellIssues?.["0.amount"]).toEqual([badAmount]);
  });
});

describe("EmbeddedListField — read-only cells, fixed rows, segmented select", () => {
  const quantity = {
    field: "quantity",
    label: "Qty",
    type: "number",
    required: true,
    readOnly: true,
  } as const;

  test("forwards readOnly and display of the cells and the fixedRows flag", async () => {
    await mount(
      invoiceLinesField({
        value: [pcsRow],
        embeddedListFixedRows: true,
        embeddedListCells: [
          {
            field: "unit",
            label: "Unit",
            type: "select",
            required: true,
            options: ["pcs", "kg"],
            display: "radio",
          },
          quantity,
        ],
        ...withoutFooter,
      }),
    );
    expect(captured?.fixedRows).toBe(true);
    expect(column("unit")?.display).toBe("radio");
    expect(column("quantity")?.readOnly).toBe(true);
    expect(column("unit")?.readOnly).toBeUndefined();
  });

  test("a paste never writes into a readOnly cell", async () => {
    const changes = await mount(
      invoiceLinesField({
        value: [pcsRow],
        embeddedListCells: [
          quantity,
          { field: "unitPrice", label: "Unit Price", type: "money", required: true },
        ],
        ...withoutFooter,
      }),
    );

    captured?.onPasteCells?.(0, 0, [["9", "5,00"]]);

    expect(lastRows(changes)[0]?.["quantity"]).toBe(1);
    expect(lastRows(changes)[0]?.["unitPrice"]).toBe(500);
  });

  test("with fixedRows a paste past the last row does not append rows", async () => {
    const changes = await mount(
      invoiceLinesField({ value: [pcsRow], embeddedListFixedRows: true }),
    );

    captured?.onPasteCells?.(0, 2, [
      ["2", "200"],
      ["3", "300"],
    ]);

    expect(lastRows(changes).length).toBe(1);
    expect(lastRows(changes)[0]?.["quantity"]).toBe(2);
  });
});

describe("EmbeddedListField — labelled footer totals", () => {
  test("a labelled entry sums its from columns under the translated label; a string keeps the column label", async () => {
    await mount(
      invoiceLinesField({
        value: [
          { amount: 10000, vatAmount: 1900 },
          { amount: 5000, vatAmount: 950 },
        ],
        embeddedListCells: [
          { field: "amount", label: "Amount", type: "money", required: true },
          { field: "vatAmount", label: "VAT amount", type: "money", required: false },
        ],
        embeddedListDerived: {},
        embeddedListTotals: [
          "amount",
          { label: "kumiko.actionForm.success", from: ["amount", "vatAmount"] },
        ],
      }),
    );
    expect(captured?.totals).toEqual([
      { field: "amount", label: "Amount", value: 15000 },
      {
        field: "amount+vatAmount:kumiko.actionForm.success",
        label: "Done.",
        value: 17850,
        money: true,
      },
    ]);
  });
});

describe("EmbeddedListField — measurement card placement", () => {
  const limit = (field: string, label: string, readOnly: boolean) =>
    ({ field, label, type: "number", required: false, ...(readOnly && { readOnly }) }) as const;

  // Editable limits stay their own rows so phone users can still fill them.
  test.each<[string, boolean, { min: string; max: string } | undefined, boolean | undefined]>([
    ["read-only limits fold into the value's hint", true, { min: "min", max: "max" }, true],
    ["editable limits stay their own rows", false, undefined, undefined],
  ])("%s", async (_name, readOnly, cardLimits, hiddenInCard) => {
    await mount(
      invoiceLinesField({
        value: [{ measured: 5, min: 1, max: 9 }],
        embeddedListCells: [
          { field: "measured", label: "Measured", type: "number", required: true },
          limit("min", "Min", readOnly),
          limit("max", "Max", readOnly),
          { field: "ok", label: "OK", type: "text", required: false },
        ],
        embeddedListDerived: {
          ok: { op: "inRange", from: ["measured", "min", "max"] },
        } as unknown as EditFieldViewModel["embeddedListDerived"],
        embeddedListTotals: undefined,
      }),
    );
    expect(column("measured")?.cardLimits).toEqual(cardLimits);
    expect(column("min")?.hiddenInCard).toBe(hiddenInCard);
    expect(column("max")?.hiddenInCard).toBe(hiddenInCard);
    expect(column("ok")?.cardAttachedTo).toBe("measured");
  });
});

describe("EmbeddedListField — reference cells", () => {
  const products = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `p-${String(index + 1).padStart(3, "0")}`,
      name: `Product ${index + 1}`,
    }));
  const rowFor = (product: string) => ({ product, unit: "pcs", quantity: 1, unitPrice: 100 });

  test("more distinct stored references than the list handler's limit still resolve the first chunk", async () => {
    const productRows = products(REFERENCE_LIST_LOOKUP_LIMIT + 1);
    const value = productRows.map((product) => rowFor(product.id));
    await mount(invoiceLinesField({ value, embeddedListMaxItems: 500 }), { productRows });

    await waitFor(() => {
      expect(column("product")?.referenceOptions).toContainEqual({
        value: "p-150",
        label: "Product 150",
      });
    });
  });

  test("a stored reference beyond the first options page keeps its label", async () => {
    const productRows = products(REFERENCE_COMBOBOX_LIMIT + 10);
    const last = productRows.at(-1);
    await mount(invoiceLinesField({ value: [rowFor(last?.id ?? "")] }), { productRows });

    await waitFor(() => {
      expect(column("product")?.referenceOptions).toContainEqual({
        value: last?.id ?? "",
        label: `Product ${productRows.length}`,
      });
    });
  });
});
