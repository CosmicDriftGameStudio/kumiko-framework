import { describe, expect, test } from "bun:test";
import { render, screen as rtlScreen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { type NavApi, NavProvider } from "../../app/nav.tsx";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Dispatcher, EditRelatedListSectionViewModel } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type CorePrimitives,
  type DataTableProps,
  type FillContainerProps,
  PrimitivesProvider,
  type SectionProps,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import { RelatedListSection } from "../related-list-section.tsx";

const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const testSection: ComponentType<SectionProps> = ({ testId, children }) => (
  <div data-testid={testId}>{children}</div>
);

const testBanner = ({ children, testId }: { children?: ReactNode; testId?: string }) => (
  <div data-testid={testId}>{children}</div>
);

const testDataTable: ComponentType<DataTableProps> = ({ rows }) => (
  <table>
    <tbody>
      {rows.map((row) => (
        <tr key={row.id} data-testid={`row-${row.id}`} />
      ))}
    </tbody>
  </table>
);

function testPrimitives(): CorePrimitives {
  return createStubPrimitives({
    Banner: testBanner,
    Field: passChildren,
    DataTable: testDataTable,
    Section: testSection,
    Card: passChildren,
    Grid: passChildren,
    GridCell: passChildren,
  });
}

function stubDispatcher(): { dispatcher: Dispatcher } {
  const dispatcher: Dispatcher = createMockDispatcher({
    query: async () => ({
      isSuccess: true,
      data: { rows: [{ id: "r1", name: "Alice" }], nextCursor: null },
    }),
  });
  return { dispatcher };
}

function stubNav(): { nav: NavApi } {
  const nav: NavApi = {
    route: undefined,
    navigate: () => {},
    replace: () => {},
    hrefFor: () => "#",
    searchParams: {},
    setSearchParams: () => {},
  };
  return { nav };
}

const historySection: EditRelatedListSectionViewModel = {
  kind: "relatedList",
  title: "History",
  query: "orders:query:notifications:list",
  columns: [{ field: "name" }],
};

type SectionExtraProps = Partial<Parameters<typeof RelatedListSection>[0]>;

function renderWithPrimitives(
  primitives: CorePrimitives,
  section: EditRelatedListSectionViewModel,
  extra: SectionExtraProps = {},
) {
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={stubDispatcher().dispatcher}>
        <PrimitivesProvider value={primitives}>
          <NavProvider value={stubNav().nav}>
            <RelatedListSection
              section={section}
              parentId="order-1"
              record={{ id: "order-1", status: "closed" }}
              featureName="orders"
              {...extra}
            />
          </NavProvider>
        </PrimitivesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
}

const testIdFillContainer: ComponentType<FillContainerProps> = ({ testId, children }) => (
  <div data-testid={testId}>{children}</div>
);

const testIdCard: ComponentType<{ testId?: string; children?: ReactNode }> = ({
  testId,
  children,
}) => <div data-testid={testId}>{children}</div>;

describe("RelatedListSection — testId override", () => {
  const withTestId: EditRelatedListSectionViewModel = { ...historySection, testId: "history-list" };

  test("a declared testId names the stacked section instead of the title-derived id", async () => {
    renderWithPrimitives(testPrimitives(), withTestId);
    await waitFor(() => rtlScreen.getByTestId("row-r1"));
    rtlScreen.getByTestId("history-list");
    expect(rtlScreen.queryByTestId("related-list-History")).toBeNull();
  });

  test("the declared testId also applies in tabs mode (hideTitle) and in a framed card", async () => {
    const tabs = renderWithPrimitives(
      { ...testPrimitives(), FillContainer: testIdFillContainer },
      withTestId,
      { hideTitle: true },
    );
    await waitFor(() => rtlScreen.getByTestId("row-r1"));
    rtlScreen.getByTestId("history-list");
    expect(rtlScreen.queryByTestId("related-list-card")).toBeNull();
    tabs.unmount();

    renderWithPrimitives({ ...testPrimitives(), Card: testIdCard }, withTestId, {
      framedCard: true,
    });
    await waitFor(() => rtlScreen.getByTestId("row-r1"));
    rtlScreen.getByTestId("history-list");
  });

  test("without a testId the title-derived ids stay", async () => {
    const tabs = renderWithPrimitives(
      { ...testPrimitives(), FillContainer: testIdFillContainer },
      historySection,
      { hideTitle: true },
    );
    await waitFor(() => rtlScreen.getByTestId("row-r1"));
    rtlScreen.getByTestId("related-list-card");
    tabs.unmount();

    renderWithPrimitives(testPrimitives(), historySection);
    await waitFor(() => rtlScreen.getByTestId("row-r1"));
    rtlScreen.getByTestId("related-list-History");
  });
});

describe("RelatedListSection — framed card padding", () => {
  const paddedCard = ({
    options,
    testId,
    children,
  }: {
    options?: { padded?: boolean };
    testId?: string;
    children?: ReactNode;
  }) => (
    <div data-testid={testId} data-padded={String(options?.padded)}>
      {children}
    </div>
  );

  test("a photo grid card is padded, a table card stays edge to edge", async () => {
    const primitives = { ...testPrimitives(), Card: paddedCard };
    const photoSection: EditRelatedListSectionViewModel = {
      ...historySection,
      photoGrid: { imageField: "image" },
    };
    const photos = renderWithPrimitives(primitives, photoSection, { framedCard: true });
    await waitFor(() =>
      expect(rtlScreen.getByTestId("related-list-History").getAttribute("data-padded")).toBe(
        "true",
      ),
    );
    photos.unmount();

    renderWithPrimitives(primitives, historySection, { framedCard: true });
    await waitFor(() =>
      expect(rtlScreen.getByTestId("related-list-History").getAttribute("data-padded")).toBe(
        "false",
      ),
    );
  });
});

describe("RelatedListSection — rowActionsWhen and the row click", () => {
  const captureRowClick = (section: EditRelatedListSectionViewModel) => {
    const seen: Array<DataTableProps["onRowClick"]> = [];
    const capturing: ComponentType<DataTableProps> = (props) => {
      seen.push(props.onRowClick);
      return testDataTable(props);
    };
    renderWithPrimitives({ ...testPrimitives(), DataTable: capturing }, section, {
      onOpenDrawer: () => {},
    });
    return seen;
  };

  const locked = { field: "status", eq: "open" } as const;

  test("a locked section passes no row click for a drawer rowClick action, so rows are not links", async () => {
    const seen = captureRowClick({
      ...historySection,
      rowActionsWhen: locked,
      rowActions: [
        {
          kind: "drawer",
          id: "adjust",
          label: "actions.adjust",
          screen: "adjust-form",
          rowClick: true,
        },
      ],
    });
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(seen.every((handler) => handler === undefined)).toBe(true);
  });

  test("a locked section keeps the row click of a navigate action", async () => {
    const seen = captureRowClick({
      ...historySection,
      rowActionsWhen: locked,
      rowActions: [
        { kind: "navigate", id: "open", label: "actions.open", screen: "detail", rowClick: true },
      ],
    });
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(seen.at(-1)).toBeDefined();
  });
});
