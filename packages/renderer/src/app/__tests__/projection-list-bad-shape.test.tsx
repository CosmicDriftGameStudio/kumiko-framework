// A projectionList query handler that doesn't honor the PagedRows
// contract ({ rows, nextCursor }) used to fall through `rowsQuery.data?.rows
// ?? []` and silently render an empty table with HTTP 200 (prod bug on
// /session-list). This renders the real path (KumikoScreen →
// ProjectionListBody → RenderList) under a stub dispatcher returning a bare
// array, and proves the renderer-level shape guard surfaces an error banner
// instead of an empty list — plus that a correctly-shaped response still
// renders rows.

import { describe, expect, test } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { render, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { type BannerProps, type DataTableProps, PrimitivesProvider } from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import type { NavApi } from "../nav.tsx";
import { NavProvider } from "../nav.tsx";

let capturedProps: DataTableProps | undefined;
const captureDataTable: ComponentType<DataTableProps> = (props) => {
  capturedProps = props;
  return null;
};
const getCapturedProps = (): DataTableProps | undefined => capturedProps;
const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

// passChildren would drop testId — the bad-shape test asserts on which
// banner rendered, so it needs a real (if minimal) wrapper element.
const TestBanner: ComponentType<BannerProps> = ({ children, testId }) => (
  <div data-testid={testId}>{children}</div>
);

const testPrimitives = createStubPrimitives({
  Button: noop,
  Banner: TestBanner,
  Field: passChildren,
  Input: noop,
  DataTable: captureDataTable,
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

function stubDispatcher(queryResult: unknown): Dispatcher {
  return createMockDispatcher({
    write: async () => ({ isSuccess: true, data: {} }),
    query: async () => ({ isSuccess: true, data: queryResult }),
    batch: async () => ({ isSuccess: true, results: [] }),
  });
}

function buildSchema(screen: ProjectionListScreenDefinition): FeatureSchema {
  return {
    featureName: "ledger",
    entities: {},
    screens: [screen],
  } as FeatureSchema;
}

const nav: NavApi = {
  route: { screenId: "ledger:screen:schedule-list" },
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

function renderProjectionList(
  screen: ProjectionListScreenDefinition,
  queryResult: unknown,
): ReturnType<typeof render> {
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de-DE" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={stubDispatcher(queryResult)}>
        <NavProvider value={nav}>
          <PrimitivesProvider value={testPrimitives}>
            <KumikoScreen schema={buildSchema(screen)} qn="ledger:screen:schedule-list" />
          </PrimitivesProvider>
        </NavProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
}

const screen: ProjectionListScreenDefinition = {
  id: "schedule-list",
  type: "projectionList",
  query: "ledger:query:schedule:list",
  columns: ["description"],
};

describe("ProjectionListBody — PagedRows shape guard", () => {
  test("a bare-array query response renders the bad-shape error banner, not an empty table", async () => {
    capturedProps = undefined;
    const { container } = renderProjectionList(screen, [{ id: "1", description: "acme" }]);

    const banner = await waitFor(() => {
      const el = container.querySelector('[data-testid="kumiko-screen-projection-list-bad-shape"]');
      if (el === null) throw new Error("bad-shape banner not rendered");
      return el;
    });
    expect(banner.textContent).toContain("schedule-list");
    expect(banner.textContent).toContain("ledger:query:schedule:list");
    expect(getCapturedProps()).toBeUndefined();
  });

  test("an envelope whose rows are not a list renders the bad-shape banner instead of crashing", async () => {
    capturedProps = undefined;
    const { container } = renderProjectionList(screen, { rows: { id: "1" }, nextCursor: null });

    await waitFor(() => {
      if (
        container.querySelector('[data-testid="kumiko-screen-projection-list-bad-shape"]') === null
      ) {
        throw new Error("bad-shape banner not rendered");
      }
    });
    expect(getCapturedProps()).toBeUndefined();
  });

  test("a correct { rows, nextCursor } response renders the rows, no error banner", async () => {
    capturedProps = undefined;
    const { container } = renderProjectionList(screen, {
      rows: [{ id: "1", description: "acme" }],
      nextCursor: null,
    });

    await waitFor(() => expect(getCapturedProps()).toBeDefined());
    expect(getCapturedProps()?.rows).toHaveLength(1);
    expect(
      container.querySelector('[data-testid="kumiko-screen-projection-list-bad-shape"]'),
    ).toBeNull();
  });
});
