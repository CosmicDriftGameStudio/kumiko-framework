// "Show all" in the empty state of a list narrowed by defaultFilters must turn the defaults off;
// the filter bar's reset goes back to them, so wiring it to the empty state left the button dead.

import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { fireEvent, render, screen } from "@testing-library/react";
import { type ComponentType, useMemo, useState } from "react";
import { type NavApi, NavProvider } from "../../app/nav.tsx";
import { projectionFilterStateProps } from "../../app/projection-list-render-props.ts";
import { type ListUrlStateApi, useListUrlState } from "../../hooks/use-list-url-state.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { type DataTableProps, PrimitivesProvider } from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { RenderList } from "../render-list.tsx";
import { composeEmptyState } from "../render-list-toolbar.tsx";

const TestDataTable: ComponentType<DataTableProps> = ({ rows, emptyState }) =>
  rows.length === 0 ? (
    <div>{emptyState}</div>
  ) : (
    <ul>
      {rows.map((row) => (
        <li key={row.id} data-testid={`row-${row.id}`}>
          {row.id}
        </li>
      ))}
    </ul>
  );

const primitives = createStubPrimitives({
  Button: ({ children, onClick, testId }) => (
    <button
      type="button"
      data-testid={testId}
      onClick={() => {
        void onClick?.();
      }}
    >
      {children}
    </button>
  ),
  Text: ({ children }) => <span>{children}</span>,
  DataTable: TestDataTable,
});

const entity: EntityDefinition = {
  name: "order",
  fields: {
    status: {
      type: "text",
      allowPlaintext: "test fixture value, not personal data",
      maxLength: 20,
      required: false,
      searchable: false,
      sortable: false,
    },
  },
};

const listScreen: EntityListScreenDefinition = {
  id: "order-list",
  type: "entityList",
  entity: "order",
  columns: ["status"],
};

const defaultFilters = { status: ["open"] };
const allRows = [
  { id: "a", status: "open" },
  { id: "b", status: "closed" },
];

function withProviders(children: React.ReactNode, nav?: NavApi) {
  const body = (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <PrimitivesProvider value={primitives}>{children}</PrimitivesProvider>
    </LocaleProvider>
  );
  return nav === undefined ? body : <NavProvider value={nav}>{body}</NavProvider>;
}

function renderEmptyList(handlers: {
  readonly onShowAll: () => void;
  readonly onFilterReset: () => void;
}) {
  render(
    withProviders(
      <RenderList
        screen={listScreen}
        entity={entity}
        rows={[]}
        featureName="orders"
        defaultFilterActive
        onShowAll={handlers.onShowAll}
        onFilterReset={handlers.onFilterReset}
      />,
    ),
  );
}

function ListHarness({ rows }: { readonly rows: readonly { id: string; status: string }[] }) {
  const [params, setParams] = useState<Record<string, string>>({});
  const nav = useMemo<NavApi>(
    () => ({
      route: undefined,
      navigate: mock(),
      replace: mock(),
      hrefFor: () => "",
      searchParams: params,
      setSearchParams: (updates) =>
        setParams((prev) => {
          const next = { ...prev };
          for (const [k, v] of Object.entries(updates)) {
            if (v === null) delete next[k];
            else next[k] = v;
          }
          return next;
        }),
    }),
    [params],
  );
  return withProviders(<ListBody rows={rows} />, nav);
}

function ListBody({ rows }: { readonly rows: readonly { id: string; status: string }[] }) {
  const urlState = useListUrlState("orders", defaultFilters);
  const selected = urlState.filters["status"] ?? [];
  const visible = rows.filter((row) => selected.length === 0 || selected.includes(row.status));
  return (
    <div>
      <button type="button" data-testid="filter-reset" onClick={urlState.clearFilters}>
        reset
      </button>
      <RenderList
        screen={listScreen}
        entity={entity}
        rows={visible.map((row) => ({ id: row.id, values: { status: row.status } }))}
        featureName="orders"
        defaultFilterActive
        onShowAll={urlState.showAllFilters}
        onFilterReset={urlState.clearFilters}
      />
    </div>
  );
}

describe("empty state create button", () => {
  function renderEmpty(createInToolbar: boolean | undefined) {
    render(
      <PrimitivesProvider value={primitives}>
        {composeEmptyState({
          Text: primitives.Text,
          Button: primitives.Button,
          emptyState: undefined,
          onCreate: () => {},
          emptyContent: { title: "Keine Einheiten", description: "Lege die erste an." },
          narrowed: false,
          namedFilterEmpty: undefined,
          defaultFilterActive: false,
          onShowAll: undefined,
          translate: (key) => key,
          createInPageHeader: false,
          ...(createInToolbar !== undefined && { createInToolbar }),
          effectiveCreateLabel: "Neu",
          createIcon: "plus",
        })}
      </PrimitivesProvider>,
    );
  }

  test("is shown by default", () => {
    renderEmpty(undefined);
    expect(screen.getByTestId("render-list-empty-create").textContent).toBe("Neu");
  });

  test("is left out when the toolbar offers the same action, the texts stay", () => {
    renderEmpty(true);
    expect(screen.queryByTestId("render-list-empty-create")).toBeNull();
    screen.getByText("Keine Einheiten");
    screen.getByText("Lege die erste an.");
  });
});

describe("RenderList empty state Show all", () => {
  test("Show all calls onShowAll and not onFilterReset", () => {
    const onShowAll = mock();
    const onFilterReset = mock();
    renderEmptyList({ onShowAll, onFilterReset });
    fireEvent.click(screen.getByTestId("render-list-empty-show-all"));
    expect(onShowAll).toHaveBeenCalledTimes(1);
    expect(onFilterReset).not.toHaveBeenCalled();
  });

  test("Show all lists the rows the defaults hid", () => {
    render(<ListHarness rows={[{ id: "b", status: "closed" }]} />);
    expect(screen.queryByTestId("row-b")).toBeNull();
    fireEvent.click(screen.getByTestId("render-list-empty-show-all"));
    expect(screen.getByTestId("row-b").textContent).toBe("b");
  });

  test("the filter bar reset still returns to the defaults", () => {
    render(<ListHarness rows={allRows} />);
    fireEvent.click(screen.getByTestId("filter-reset"));
    expect(screen.getByTestId("row-a").textContent).toBe("a");
    expect(screen.queryByTestId("row-b")).toBeNull();
  });
});

function UrlStateProbe({ capture }: { readonly capture: (state: ListUrlStateApi) => void }) {
  capture(useListUrlState("orders", defaultFilters));
  return null;
}

describe("projectionFilterStateProps", () => {
  test("wires the empty state's Show all to the URL state's showAllFilters, reset to clearFilters", () => {
    const captures: ListUrlStateApi[] = [];
    const nav: NavApi = {
      route: undefined,
      navigate: mock(),
      replace: mock(),
      hrefFor: () => "",
      searchParams: {},
      setSearchParams: mock(),
    };
    render(withProviders(<UrlStateProbe capture={(state) => captures.push(state)} />, nav));
    const captured = captures[0];
    if (captured === undefined) throw new Error("probe did not render");
    const props = projectionFilterStateProps(
      [{ field: "status", label: "Status", options: [{ value: "open", label: "Open" }] }],
      [],
      captured,
      undefined,
      defaultFilters,
    );
    expect(props.onShowAll).toBe(captured.showAllFilters);
    expect(props.onFilterReset).toBe(captured.clearFilters);
  });
});
