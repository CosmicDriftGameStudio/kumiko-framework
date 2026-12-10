// "Show all" in the empty state of a list narrowed by defaultFilters must turn the defaults off;
// the filter bar's reset goes back to them, so wiring it to the empty state left the button dead.

import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useMemo, useState } from "react";
import { type NavApi, NavProvider } from "../../app/nav.tsx";
import { useListUrlState } from "../../hooks/use-list-url-state.ts";
import { PrimitivesProvider } from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { composeEmptyState } from "../render-list-toolbar.tsx";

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
});

const defaultFilters = { status: ["open"] };
const allRows = [
  { id: "a", status: "open" },
  { id: "b", status: "closed" },
];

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
  return (
    <NavProvider value={nav}>
      <ListBody rows={rows} />
    </NavProvider>
  );
}

function ListBody({ rows }: { readonly rows: readonly { id: string; status: string }[] }) {
  const urlState = useListUrlState("orders", defaultFilters);
  const selected = urlState.filters["status"] ?? [];
  const visible = rows.filter((row) => selected.length === 0 || selected.includes(row.status));
  const empty: ReactNode = composeEmptyState({
    Button: primitives.Button,
    emptyState: undefined,
    onCreate: undefined,
    emptyContent: undefined,
    narrowed: false,
    namedFilterEmpty: undefined,
    defaultFilterActive: true,
    onShowAll: urlState.showAllFilters,
    translate: (key) => key,
    createInPageHeader: false,
    effectiveCreateLabel: "New",
    createIcon: "plus",
  });
  return (
    <div>
      <button type="button" data-testid="filter-reset" onClick={urlState.clearFilters}>
        reset
      </button>
      {visible.length === 0 ? (
        empty
      ) : (
        <ul>
          {visible.map((row) => (
            <li key={row.id} data-testid={`row-${row.id}`}>
              {row.id}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

describe("empty state create button", () => {
  function renderEmpty(createInToolbar: boolean | undefined) {
    render(
      <PrimitivesProvider value={primitives}>
        {composeEmptyState({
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

describe("empty state Show all with default filters", () => {
  test("Show all lists the rows the defaults hid", () => {
    render(
      <PrimitivesProvider value={primitives}>
        <ListHarness rows={[{ id: "b", status: "closed" }]} />
      </PrimitivesProvider>,
    );
    expect(screen.queryByTestId("row-b")).toBeNull();
    fireEvent.click(screen.getByTestId("render-list-empty-show-all"));
    expect(screen.getByTestId("row-b").textContent).toBe("b");
  });

  test("the filter bar reset still returns to the defaults", () => {
    render(
      <PrimitivesProvider value={primitives}>
        <ListHarness rows={allRows} />
      </PrimitivesProvider>,
    );
    fireEvent.click(screen.getByTestId("filter-reset"));
    expect(screen.getByTestId("row-a").textContent).toBe("a");
    expect(screen.queryByTestId("row-b")).toBeNull();
  });
});
