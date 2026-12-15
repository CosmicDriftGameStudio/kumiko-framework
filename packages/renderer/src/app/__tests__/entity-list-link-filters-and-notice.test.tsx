// A link may open a list with a plain param named like one of its filters, and a list may carry a
// full-width notice above the table. Both go through the real KumikoScreen path.
import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { type ComponentType, type ReactNode, useState } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  type BannerProps,
  type ButtonProps,
  type DataTableProps,
  PrimitivesProvider,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import { type NavApi, NavProvider, type NavTarget } from "../nav.tsx";

const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const queryPayloads: unknown[] = [];

function stubDispatcher(): Dispatcher {
  return createMockDispatcher({
    write: async () => ({ isSuccess: true, data: {} }),
    query: async (_type, payload) => {
      queryPayloads.push(payload);
      return { isSuccess: true, data: { rows: [], total: 0 } };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
  });
}

function buildSchema(notice?: EntityListScreenDefinition["notice"]): FeatureSchema {
  const entity: EntityDefinition = {
    name: "entity",
    fields: {
      status: { type: "select", options: ["open", "done"], filterable: true, required: false },
    },
  };
  const listScreen: EntityListScreenDefinition = {
    id: "org-list",
    type: "entityList",
    entity: "org",
    columns: ["status"],
    ...(notice !== undefined && { notice }),
  };
  return {
    featureName: "orgs",
    entities: { org: entity },
    screens: [listScreen],
  } as FeatureSchema;
}

const captured: { table?: DataTableProps } = {};
const latestTable = (): DataTableProps | undefined => captured.table;
const capturingDataTable: ComponentType<DataTableProps> = (props) => {
  captured.table = props;
  return null;
};
const bannerWithActions = ({ children, actions, variant, testId }: BannerProps): ReactNode => (
  <div data-testid={testId} data-variant={variant}>
    {children}
    {actions}
  </div>
);
const plainButton = ({ children, onClick, testId }: ButtonProps): ReactNode => (
  <button type="button" data-testid={testId} onClick={onClick}>
    {children}
  </button>
);

const navigated: { target: NavTarget; searchParams?: Record<string, string> }[] = [];
let finalParams: Readonly<Record<string, string>> = {};

function Harness({
  initialParams,
  schema,
  routedScreenId = "orgs:org-list",
}: {
  readonly initialParams: Record<string, string>;
  readonly schema: FeatureSchema;
  readonly routedScreenId?: string;
}): ReactNode {
  const [params, setParams] = useState<Record<string, string>>(initialParams);
  finalParams = params;
  const nav: NavApi = {
    route: { screenId: routedScreenId },
    navigate: (target, options) => {
      navigated.push({
        target,
        ...(options?.searchParams !== undefined && { searchParams: options.searchParams }),
      });
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: params,
    setSearchParams: (updates) =>
      setParams((current) => {
        const next: Record<string, string> = { ...current };
        for (const [key, value] of Object.entries(updates)) {
          if (value === null) delete next[key];
          else next[key] = value;
        }
        return next;
      }),
  };
  const primitives = createStubPrimitives({
    Button: plainButton,
    Banner: bannerWithActions,
    Field: passChildren,
    Input: noop,
    DataTable: capturingDataTable,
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
  return (
    <LocaleProvider resolver={createStaticLocaleResolver({ locale: "es-ES" })}>
      <DispatcherProvider dispatcher={stubDispatcher()}>
        <NavProvider value={nav}>
          <PrimitivesProvider value={primitives}>
            <KumikoScreen schema={schema} qn="orgs:screen:org-list" />
          </PrimitivesProvider>
        </NavProvider>
      </DispatcherProvider>
    </LocaleProvider>
  );
}

describe("link params as list filters", () => {
  test("a param named like a filter opens the list with that filter set, and the user can remove it", async () => {
    captured.table = undefined;
    queryPayloads.length = 0;
    render(<Harness initialParams={{ status: "done" }} schema={buildSchema()} />);
    await waitFor(() => expect(finalParams["org-list.f.status"]).toBe("done"));
    expect(finalParams["status"]).toBeUndefined();
    await waitFor(() => expect(latestTable()).toBeDefined());
    await waitFor(() => expect(latestTable()?.filterValues?.["status"]).toEqual(["done"]));
    // The list mounts only after the param moved into the filter key: no query without the filter.
    expect(queryPayloads.length).toBeGreaterThan(0);
    for (const payload of queryPayloads) expect(JSON.stringify(payload)).toContain("done");
    latestTable()?.onFilterChange?.("status", []);
    await waitFor(() => expect(finalParams["org-list.f.status"]).toBeUndefined());
    expect(finalParams["status"]).toBeUndefined();
  });

  test("a param naming no filter is ignored and stays out of the list query", async () => {
    queryPayloads.length = 0;
    render(<Harness initialParams={{ colour: "red" }} schema={buildSchema()} />);
    await waitFor(() => expect(queryPayloads.length).toBeGreaterThan(0));
    expect(JSON.stringify(queryPayloads)).not.toContain("red");
    expect(finalParams).toEqual({ colour: "red" });
  });

  test("a list embedded in another screen leaves that screen's param in the URL and unfiltered", async () => {
    queryPayloads.length = 0;
    render(
      <Harness
        initialParams={{ status: "done" }}
        schema={buildSchema()}
        routedScreenId="org-detail"
      />,
    );
    await waitFor(() => expect(queryPayloads.length).toBeGreaterThan(0));
    expect(JSON.stringify(queryPayloads)).not.toContain("done");
    expect(finalParams).toEqual({ status: "done" });
  });
});

describe("list notice", () => {
  test("shows the text above the table and its link opens the target list with the filter param", async () => {
    navigated.length = 0;
    const { findByTestId } = render(
      <Harness
        initialParams={{}}
        schema={buildSchema({
          text: "These are the imported accounts.",
          tone: "warn",
          link: {
            label: "Ver importados",
            screen: "orgs:screen:org-list",
            params: { status: "open" },
          },
        })}
      />,
    );
    const banner = await findByTestId("kumiko-list-notice");
    expect(banner.textContent).toContain("These are the imported accounts.");
    expect(banner.getAttribute("data-variant")).toBe("warning");
    fireEvent.click(await findByTestId("kumiko-list-notice-link"));
    expect(navigated).toEqual([
      { target: { screenId: "org-list" }, searchParams: { status: "open" } },
    ]);
  });

  test("a list without a notice draws no banner", async () => {
    captured.table = undefined;
    const { queryByTestId } = render(<Harness initialParams={{}} schema={buildSchema()} />);
    await waitFor(() => expect(latestTable()).toBeDefined());
    expect(queryByTestId("kumiko-list-notice")).toBeNull();
  });
});
