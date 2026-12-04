// EditRelatedListSection footnote, headerProgress and display "textBlocks".

import { describe, expect, test } from "bun:test";
import { render, screen as rtlScreen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { NavProvider } from "../../app/nav.tsx";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { EditRelatedListSectionViewModel } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type ButtonProps,
  type CardProps,
  type CorePrimitives,
  type DataTableProps,
  type FillContainerProps,
  PrimitivesProvider,
  type TextProps,
} from "../../primitives.tsx";
import {
  createMockDispatcher,
  createStubPrimitives,
  type MockWriteHandler,
} from "../../testing.ts";
import { RelatedListSection } from "../related-list-section.tsx";

const noop = () => {};
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;
const testDataTable: ComponentType<DataTableProps> = () => <table />;
const testText = ({ children, testId }: TextProps) => <span data-testid={testId}>{children}</span>;

const testButton = ({ children, onClick }: ButtonProps) => (
  <button type="button" onClick={() => void onClick?.()}>
    {children}
  </button>
);

const testFillContainer = ({ children, testId }: FillContainerProps) => (
  <div data-testid={testId}>{children}</div>
);
const testCard = ({ slots, children }: CardProps) => (
  <div>
    {slots?.headerActions}
    {children}
  </div>
);

function testPrimitives(): CorePrimitives {
  return createStubPrimitives({
    Banner: passChildren,
    Field: passChildren,
    DataTable: testDataTable,
    Section: passChildren,
    Card: testCard,
    FillContainer: testFillContainer,
    Grid: passChildren,
    GridCell: passChildren,
    Text: testText,
    Button: testButton,
  });
}

const baseSection: EditRelatedListSectionViewModel = {
  kind: "relatedList",
  title: "Hints",
  query: "orders:query:hints:list",
  columns: [{ field: "name" }],
};

function renderWithRows(
  section: EditRelatedListSectionViewModel,
  rows: readonly Record<string, unknown>[],
  embedded = false,
  write?: MockWriteHandler,
  onQuery?: (payload: unknown) => void,
) {
  const dispatcher = createMockDispatcher({
    query: (_type, payload) => {
      onQuery?.(payload);
      return { isSuccess: true, data: { rows, nextCursor: null } };
    },
    ...(write !== undefined && { write }),
  });
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <PrimitivesProvider value={testPrimitives()}>
          <NavProvider
            value={{
              route: undefined,
              navigate: noop,
              replace: noop,
              hrefFor: () => "#",
              searchParams: {},
              setSearchParams: noop,
            }}
          >
            <RelatedListSection
              section={section}
              parentId="order-1"
              record={{ id: "order-1" }}
              featureName="orders"
              {...(embedded && { embedded: true })}
            />
          </NavProvider>
        </PrimitivesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
}

describe("RelatedListSection detail options", () => {
  test("footnote renders under the list", async () => {
    renderWithRows({ ...baseSection, footnote: "Shown to the customer." }, []);
    await waitFor(() => rtlScreen.getByTestId("related-list-footnote"));
    expect(rtlScreen.getByTestId("related-list-footnote").textContent).toBe(
      "Shown to the customer.",
    );
  });

  test("headerProgress counts the rows whose field equals the value", async () => {
    const rows = [
      { id: "a", name: "A", done: true },
      { id: "b", name: "B", done: false },
      { id: "c", name: "C", done: true },
    ];
    renderWithRows({ ...baseSection, headerProgress: { field: "done", equals: true } }, rows, true);
    await waitFor(() => rtlScreen.getByTestId("related-list-header-progress"));
    expect(rtlScreen.getByTestId("related-list-header-progress").textContent).toBe("2 of 3");
  });

  test('display "textBlocks" draws title, meta and value per row instead of the table', async () => {
    const rows = [{ id: "a", name: "Hint 1", kind: "Text", body: "Look behind the door" }];
    renderWithRows(
      {
        ...baseSection,
        display: "textBlocks",
        titleField: "name",
        metaField: "kind",
        valueField: "body",
      },
      rows,
    );
    await waitFor(() => rtlScreen.getByTestId("related-text-blocks-value-a"));
    expect(rtlScreen.getByTestId("related-text-blocks-value-a").textContent).toBe(
      "Look behind the door",
    );
    const block = rtlScreen.getByTestId("related-text-blocks-block-a").textContent;
    expect(block).toContain("Hint 1");
    expect(block).toContain("Text");
    expect(rtlScreen.queryByRole("table")).toBeNull();
  });

  test("textBlocks draws the section's row actions in each block and fires with that row", async () => {
    const rows = [
      { id: "a", name: "Hint 1", body: "First text" },
      { id: "b", name: "Hint 2", body: "Second text" },
    ];
    const written: unknown[] = [];
    renderWithRows(
      {
        ...baseSection,
        display: "textBlocks",
        titleField: "name",
        valueField: "body",
        rowActions: [
          {
            id: "copy",
            label: "Copy text",
            handler: "orders:write:copy",
            payload: { pick: ["id"] },
          },
        ],
      },
      rows,
      false,
      (type, payload) => {
        written.push({ type, payload });
        return { isSuccess: true, data: {} };
      },
    );
    await waitFor(() => rtlScreen.getByTestId("related-text-blocks-block-b"));
    const blockB = rtlScreen.getByTestId("related-text-blocks-block-b");
    await userEvent.click(within(blockB).getByRole("button", { name: "Copy text" }));
    expect(written).toEqual([{ type: "orders:write:copy", payload: { id: "b" } }]);
    expect(within(blockB).queryByRole("button", { name: "Copy" })).toBeNull();
  });

  test("defaultFilters preselects a facet and rides along on the first query", async () => {
    const payloads: Record<string, unknown>[] = [];
    renderWithRows(
      {
        ...baseSection,
        facets: [
          {
            field: "lang",
            type: "select",
            label: "Language",
            display: "chips",
            options: [
              { value: "de", label: "DE" },
              { value: "en", label: "EN" },
            ],
          },
        ],
        defaultFilters: { lang: ["de"] },
      },
      [],
      false,
      undefined,
      (payload) => payloads.push(payload as Record<string, unknown>),
    );
    await waitFor(() => expect(payloads.length).toBeGreaterThan(0));
    expect(payloads[0]?.["filters"]).toEqual([{ field: "lang", op: "in", value: ["de"] }]);
  });
});
