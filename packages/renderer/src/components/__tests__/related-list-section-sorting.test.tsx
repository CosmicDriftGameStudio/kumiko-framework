import { describe, expect, test } from "bun:test";
import {
  createDateField,
  createEntity,
  createReferenceField,
} from "@cosmicdrift/kumiko-framework/engine";
import { fireEvent, render, screen as rtlScreen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { AppFeaturesProvider } from "../../app/app-features-context.tsx";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { NavProvider } from "../../app/nav.tsx";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { EditRelatedListSectionViewModel } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { type DataTableProps, PrimitivesProvider, type SectionProps } from "../../primitives.tsx";
import { createMockDispatcher, createStubNav, createStubPrimitives } from "../../testing.ts";
import { RelatedListSection } from "../related-list-section.tsx";

type Rows = readonly Record<string, unknown>[];
type Section = Pick<
  EditRelatedListSectionViewModel,
  "columns" | "defaultSort" | "entity" | "serverSortFields" | "pageSize"
>;

const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const testSection: ComponentType<SectionProps> = ({ testId, children }) => (
  <div data-testid={testId}>{children}</div>
);

// Renders one row per query row in the passed order, so a re-sort is observable, plus one
// button per sortable column and direction, wired to onSortChange like a header click.
const sortButtonsDataTable: ComponentType<DataTableProps> = ({ rows, columns, onSortChange }) => (
  <div>
    <table>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} data-testid={`row-${row.id}`} />
        ))}
      </tbody>
    </table>
    {columns.flatMap((col) =>
      (col.sortable ? (["asc", "desc"] as const) : []).map((dir) => (
        <button
          key={`${col.field}-${dir}`}
          type="button"
          data-testid={`sort-${col.field}-${dir}`}
          onClick={() => onSortChange?.({ field: col.field, dir })}
        >
          sort
        </button>
      )),
    )}
  </div>
);

const primitives = createStubPrimitives({
  Field: passChildren,
  Section: testSection,
  Card: passChildren,
  Grid: passChildren,
  GridCell: passChildren,
  DataTable: sortButtonsDataTable,
});

/** Renders the list over `rows`, waits for them and returns the payloads the query got. */
async function renderList(
  rows: Rows,
  section: Section,
  features: readonly FeatureSchema[] = [],
): Promise<unknown[]> {
  const payloads: unknown[] = [];
  const dispatcher = createMockDispatcher({
    query: async (_type, payload) => {
      payloads.push(payload);
      return { isSuccess: true, data: { rows, nextCursor: null } };
    },
  });
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de-DE" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <AppFeaturesProvider features={features}>
          <PrimitivesProvider value={primitives}>
            <NavProvider value={createStubNav({ hrefFor: () => "#" })}>
              <RelatedListSection
                section={{
                  kind: "relatedList",
                  title: "Angebote",
                  query: "lease:query:items:list",
                  ...section,
                }}
                parentId="order-1"
                record={{ id: "order-1" }}
                featureName="lease"
              />
            </NavProvider>
          </PrimitivesProvider>
        </AppFeaturesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
  await rtlScreen.findAllByTestId(/^row-/);
  return payloads;
}

function renderedRowOrder(): string[] {
  return rtlScreen
    .getAllByTestId(/^row-/)
    .map((el) => el.getAttribute("data-testid")?.replace("row-", "") ?? "");
}

function sortBy(field: string, dir: "asc" | "desc"): void {
  fireEvent.click(rtlScreen.getByTestId(`sort-${field}-${dir}`));
}

function itemSchema(fields: Parameters<typeof createEntity>[0]["fields"]): FeatureSchema {
  const item = createEntity({ name: "item", table: "Items", fields });
  return { featureName: "lease", entities: { item }, screens: [] };
}

function ascBy(field: string, extra: Partial<Section> = {}): Section {
  return { columns: [{ field, sortable: true }], defaultSort: { field, dir: "asc" }, ...extra };
}

// Money rows reach the client rehydrated, as { amount (minor units), currency }.
const money = (amount: number, currency = "EUR") => ({ amount, currency });
const moneyColumns: Section["columns"] = [{ field: "amount", sortable: true, valueType: "money" }];
const moneyAsc = ascBy("amount", { columns: moneyColumns });

describe("RelatedListSection — sorting", () => {
  const unsortedRows = [
    { id: "r1", name: "Charlie", amount: 300 },
    { id: "r2", name: "Alice", amount: 100 },
    { id: "r3", name: "Bob", amount: 200 },
  ];
  const offerRows = [
    { id: "r1", amount: money(120000) },
    { id: "r2", amount: money(98000) },
    { id: "r3", amount: money(150000) },
  ];

  test.each<[string, Rows, Section, string[]]>([
    [
      "defaultSort sorts loaded rows client-side",
      unsortedRows,
      ascBy("amount"),
      ["r2", "r3", "r1"],
    ],
    [
      "without defaultSort the query order stays",
      unsortedRows,
      { columns: [{ field: "amount" }] },
      ["r1", "r2", "r3"],
    ],
    ["defaultSort asc on a money column orders by amount", offerRows, moneyAsc, ["r2", "r1", "r3"]],
    [
      "mixed currencies order by amount alone, like the server's column sort",
      [
        { id: "r1", amount: money(500, "USD") },
        { id: "r2", amount: money(300) },
        { id: "r3", amount: money(400, "USD") },
      ],
      moneyAsc,
      ["r2", "r3", "r1"],
    ],
    [
      "a locatedTimestamp column orders by the instant, not the local wall clock",
      [
        {
          id: "r1",
          pickup: {
            at: "2026-03-01T09:00:00",
            tz: "America/New_York",
            utc: "2026-03-01T14:00:00Z",
          },
        },
        {
          id: "r2",
          pickup: { at: "2026-03-01T10:00:00", tz: "Europe/Berlin", utc: "2026-03-01T09:00:00Z" },
        },
      ],
      ascBy("pickup"),
      ["r2", "r1"],
    ],
    [
      "timestamps within one second order by their fraction, whatever its digit count",
      [
        { id: "r1", createdAt: "2026-03-01T10:00:00.5Z" },
        { id: "r2", createdAt: "2026-03-01T10:00:00Z" },
        { id: "r3", createdAt: "2026-03-01T10:00:00.25Z" },
      ],
      ascBy("createdAt"),
      ["r2", "r3", "r1"],
    ],
    [
      "a boolean column orders false before true, like Postgres",
      [
        { id: "r1", active: true },
        { id: "r2", active: false },
      ],
      ascBy("active"),
      ["r2", "r1"],
    ],
  ])("%s", async (_name, rows, section, expected) => {
    await renderList(rows, section);
    expect(renderedRowOrder()).toEqual(expected);
  });

  test("a sort on a column the query sorts reloads with it and keeps the server order", async () => {
    const payloads = await renderList(unsortedRows, {
      columns: [{ field: "amount", sortable: true }],
      serverSortFields: ["amount"],
    });
    expect(payloads).toHaveLength(1);
    expect(payloads[0]).not.toHaveProperty("sort");

    sortBy("amount", "desc");

    await waitFor(() =>
      expect(payloads.at(-1)).toMatchObject({ sort: "amount", sortDirection: "desc" }),
    );
    // The stub answers every page in one fixed order; the server's order is final.
    expect(renderedRowOrder()).toEqual(["r1", "r2", "r3"]);
  });

  test("a defaultSort the query handles is sent with the first load", async () => {
    const section = ascBy("amount", {
      serverSortFields: ["amount", "insertedAt"],
      pageSize: 2,
    });
    const payloads = await renderList(unsortedRows, section);
    expect(payloads[0]).toMatchObject({ limit: 2, sort: "amount", sortDirection: "asc" });
    expect(renderedRowOrder()).toEqual(["r1", "r2", "r3"]);
  });

  test("without a sort, a query that sorts by insertedAt is asked for creation order", async () => {
    const payloads = await renderList(unsortedRows, {
      columns: [{ field: "amount", sortable: true }],
      serverSortFields: ["amount", "insertedAt"],
    });
    expect(payloads[0]).toMatchObject({ sort: "insertedAt", sortDirection: "asc" });
  });

  test("a descending header click on a money column orders by amount", async () => {
    await renderList(offerRows, { columns: moneyColumns });
    sortBy("amount", "desc");
    await waitFor(() => expect(renderedRowOrder()).toEqual(["r3", "r1", "r2"]));
  });

  test.each<[string, Rows, string[], string[]]>([
    [
      "empty values sit where the server list puts them: last ascending, first descending",
      [{ id: "r1", amount: money(200) }, { id: "r2" }, { id: "r3", amount: money(100) }],
      ["r3", "r1", "r2"],
      ["r2", "r1", "r3"],
    ],
    [
      "rows with the same sort value keep the server list's tie order, by id",
      [
        { id: "id-c", amount: money(100) },
        { id: "id-a", amount: money(100) },
        { id: "id-b", amount: money(50) },
      ],
      ["id-b", "id-a", "id-c"],
      ["id-a", "id-c", "id-b"],
    ],
  ])("%s", async (_name, rows, ascending, descending) => {
    await renderList(rows, moneyAsc);
    expect(renderedRowOrder()).toEqual(ascending);
    sortBy("amount", "desc");
    await waitFor(() => expect(renderedRowOrder()).toEqual(descending));
  });

  test("a field's declared sortNulls places empty values like the server list", async () => {
    await renderList(
      [
        { id: "r1", dueDate: "2026-02-01" },
        { id: "r2", dueDate: null },
        { id: "r3", dueDate: "2026-01-01" },
      ],
      ascBy("dueDate", { entity: "lease:item" }),
      [itemSchema({ dueDate: createDateField({ sortNulls: "first" }) })],
    );
    expect(renderedRowOrder()).toEqual(["r2", "r3", "r1"]);
  });

  test("a reference column the query cannot sort by label offers no sort by uuid", async () => {
    const contactId = createReferenceField({
      entity: "contact",
      personal: false,
      reason: "test_fixture",
    });
    await renderList(
      [
        { id: "r1", contactId: "c9", dueDate: "2026-02-01" },
        { id: "r2", contactId: "c1", dueDate: "2026-01-01" },
      ],
      {
        entity: "lease:item",
        columns: [
          { field: "contactId", sortable: true },
          { field: "dueDate", sortable: true },
        ],
        defaultSort: { field: "contactId", dir: "asc" },
        serverSortFields: [],
      },
      [itemSchema({ contactId, dueDate: createDateField() })],
    );
    expect(rtlScreen.queryByTestId("sort-contactId-asc")).toBeNull();
    expect(renderedRowOrder()).toEqual(["r1", "r2"]);
    sortBy("dueDate", "asc");
    await waitFor(() => expect(renderedRowOrder()).toEqual(["r2", "r1"]));
  });
});
