import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createDateField, createEntity } from "@cosmicdrift/kumiko-framework/engine";
import type { EntityEditScreenDefinition, RowAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { act, fireEvent, render, screen as rtlScreen, waitFor } from "@testing-library/react";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { AppFeaturesProvider } from "../../app/app-features-context.tsx";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { type NavApi, NavProvider, type NavTarget } from "../../app/nav.tsx";
import { resetDrawerActionWarningsForTests } from "../../app/row-actions.ts";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { UserRolesProvider } from "../../context/user-roles-context.tsx";
import type { Dispatcher, EditRelatedListSectionViewModel } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type CorePrimitives,
  type DataTableProps,
  type FillContainerProps,
  type InputProps,
  PrimitivesProvider,
  type SectionProps,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubNav, createStubPrimitives } from "../../testing.ts";
import { RelatedListSection } from "../related-list-section.tsx";

const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;
const noop = () => {};

const testSection: ComponentType<SectionProps> = ({ testId, children }) => (
  <div data-testid={testId}>{children}</div>
);

const testButton = ({
  children,
  testId,
  onClick,
  icon,
}: {
  readonly children?: ReactNode;
  readonly testId?: string;
  readonly onClick?: () => void;
  readonly icon?: string;
}) => (
  <button type="button" data-testid={testId} data-icon={icon} onClick={() => onClick?.()}>
    {children}
  </button>
);

// Every props object the table stub was rendered with.
const tableRenders: DataTableProps[] = [];
const lastTableProps = (): DataTableProps | undefined => tableRenders.at(-1);

// A minimal DataTable stub: renders one button per row per row-action,
// wired straight to the action's onTrigger — enough to prove
// RelatedListSection wires rowActions through to a real dispatch, without
// needing the production DataTable's sorting/paging/kebab-menu chrome.
// The isVisible filter mirrors the production DataTable's own row-action
// filter (renderer/web primitives/index.tsx); the production filter itself is
// covered in renderer/web's primitives.test.tsx, and the isVisible contract
// RelatedListSection hands to it is asserted directly below.
const testDataTable: ComponentType<DataTableProps> = (props) => {
  tableRenders.push(props);
  const { rows, rowActions, toolbarEnd } = props;
  return (
    <>
      {toolbarEnd}
      <table>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} data-testid={`row-${row.id}`}>
              <td>
                {(rowActions ?? [])
                  .filter((action) => action.isVisible === undefined || action.isVisible(row))
                  .map((action) => (
                    <button
                      key={action.id}
                      type="button"
                      data-testid={`action-${action.id}-${row.id}`}
                      onClick={() => void action.onTrigger(row)}
                    >
                      {action.label}
                    </button>
                  ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
};

const testInput = (props: InputProps) =>
  props.kind === "text" ? (
    <input
      data-testid={props.id}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
    />
  ) : null;

const testBanner = ({ children, testId }: { children?: ReactNode; testId?: string }) => (
  <div data-testid={testId}>{children}</div>
);

function testPrimitives(): CorePrimitives {
  return createStubPrimitives({
    Banner: testBanner,
    Button: testButton,
    Field: passChildren,
    Input: testInput,
    DataTable: testDataTable,
    Section: testSection,
    Card: passChildren,
    Grid: passChildren,
    GridCell: passChildren,
  });
}

function stubDispatcher(
  rows: readonly Record<string, unknown>[] = [{ id: "r1", name: "Alice" }],
  nextCursor: string | null = null,
  envelope: { readonly total?: number; readonly omitCursor?: boolean } = {},
): {
  dispatcher: Dispatcher;
  writes: Array<{ type: string; payload: unknown }>;
  queryCount: () => number;
} {
  const writes: Array<{ type: string; payload: unknown }> = [];
  let queryCalls = 0;
  const dispatcher: Dispatcher = createMockDispatcher({
    write: async (type, payload) => {
      writes.push({ type, payload });
      return { isSuccess: true, data: null };
    },
    query: async () => {
      queryCalls += 1;
      return {
        isSuccess: true,
        data: {
          rows,
          ...(envelope.omitCursor !== true && { nextCursor }),
          ...(envelope.total !== undefined && { total: envelope.total }),
        },
      };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  return { dispatcher, writes, queryCount: () => queryCalls };
}

function stubNav(): {
  nav: NavApi;
  navigations: NavTarget[];
  searchParams: Array<Record<string, string | null>>;
} {
  const navigations: NavTarget[] = [];
  const searchParams: Array<Record<string, string | null>> = [];
  const nav = createStubNav({
    navigate: (target) => {
      navigations.push(target);
    },
    replace: noop,
    hrefFor: () => "#",
    setSearchParams: (params) => {
      searchParams.push(params);
    },
  });
  return { nav, navigations, searchParams };
}

const rowActions: readonly RowAction[] = [
  {
    id: "resend",
    label: "actions.resend",
    handler: "orders:write:resend",
    payload: { pick: ["id"] },
  },
];

const historySection: EditRelatedListSectionViewModel = {
  kind: "relatedList",
  title: "History",
  query: "orders:query:notifications:list",
  columns: [{ field: "name" }],
  rowActions,
};

type MountOptions = {
  readonly dispatcher?: Dispatcher;
  readonly nav?: NavApi;
  readonly primitives?: Partial<CorePrimitives>;
  readonly features?: readonly FeatureSchema[];
  readonly userRoles?: readonly string[];
  readonly props?: Partial<ComponentProps<typeof RelatedListSection>>;
};

function mount(
  section: EditRelatedListSectionViewModel = historySection,
  options: MountOptions = {},
) {
  const content = (
    <PrimitivesProvider value={{ ...testPrimitives(), ...options.primitives }}>
      <NavProvider value={options.nav ?? stubNav().nav}>
        <RelatedListSection
          section={section}
          parentId="order-1"
          record={{ id: "order-1" }}
          featureName="orders"
          {...options.props}
        />
      </NavProvider>
    </PrimitivesProvider>
  );
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={options.dispatcher ?? stubDispatcher().dispatcher}>
        {options.features === undefined ? (
          content
        ) : (
          <AppFeaturesProvider features={options.features}>
            <UserRolesProvider roles={options.userRoles ?? []}>{content}</UserRolesProvider>
          </AppFeaturesProvider>
        )}
      </DispatcherProvider>
    </LocaleProvider>,
  );
}

const waitForRow = (id: string) => waitFor(() => rtlScreen.getByTestId(`row-${id}`));

function positions(
  overrides: Partial<EditRelatedListSectionViewModel> = {},
): EditRelatedListSectionViewModel {
  return {
    kind: "relatedList",
    title: "Positions",
    query: "lease:query:items:list",
    columns: [{ field: "name" }],
    ...overrides,
  };
}

async function clickCreateAndAwaitNavigation(navigations: NavTarget[]): Promise<void> {
  await waitForRow("r1");
  rtlScreen.getByTestId("render-list-toolbar-action-create").click();
  await waitFor(() => expect(navigations).toHaveLength(1));
}

beforeEach(() => {
  tableRenders.length = 0;
});

describe("RelatedListSection column value type", () => {
  test("a column declaring valueType money reaches the table as a money column", async () => {
    mount({
      ...historySection,
      columns: [{ field: "name" }, { field: "betrag", valueType: "money" }],
    });

    await waitForRow("r1");
    const types = Object.fromEntries(
      (lastTableProps()?.columns ?? []).map((c) => [c.field, c.type]),
    );
    expect(types["betrag"]).toBe("money");
    expect(types["name"]).toBe("text");
  });
});

describe("RelatedListSection — tabs-mode card chrome", () => {
  // The tab card frames the list, so the table drops its own frame and scrolls.
  test("hideTitle (tabs mode): no Section wrapper, chromeless table with scrollBody", async () => {
    mount(historySection, { props: { hideTitle: true } });

    await waitForRow("r1");
    expect(rtlScreen.queryByTestId(`related-list-${historySection.title}`)).toBeNull();
    expect(lastTableProps()?.chromeless).toBe(true);
    expect(lastTableProps()?.scrollBody).toBe(true);
  });

  test("stacked mode: keeps its Section wrapper and an un-chromeless, unbounded table", async () => {
    mount();

    await waitForRow("r1");
    rtlScreen.getByTestId(`related-list-${historySection.title}`);
    expect(lastTableProps()?.chromeless).toBeUndefined();
    expect(lastTableProps()?.scrollBody).toBeUndefined();
    expect(lastTableProps()?.screenPadding).toBe(false);
  });
});

const fillContainer: ComponentType<FillContainerProps> = ({ children, grow }) => (
  <div data-testid="fill-container" data-grow={grow === true ? "1" : "0"}>
    {children}
  </div>
);

describe("RelatedListSection — hideTitle FillContainer", () => {
  const primitives = { FillContainer: fillContainer };

  test("with a FillContainer primitive the list lands inside it", async () => {
    mount(historySection, { primitives, props: { hideTitle: true } });

    const container = await rtlScreen.findByTestId("fill-container");
    await waitForRow("r1");
    expect(container.contains(rtlScreen.getByTestId("row-r1"))).toBe(true);
    expect(container.getAttribute("data-grow")).toBe("0");
  });

  test("the FillContainer never grows, even on a fill-height screen", async () => {
    // Not a declared prop: spread so a stray grow still reaches the component.
    const fillHeight = { grow: true };
    mount(historySection, { primitives, props: { hideTitle: true, ...fillHeight } });

    const container = await rtlScreen.findByTestId("fill-container");
    expect(container.getAttribute("data-grow")).toBe("0");
  });

  test("without a FillContainer primitive the list renders directly", async () => {
    mount(historySection, { props: { hideTitle: true } });

    await waitForRow("r1");
    expect(rtlScreen.queryByTestId("fill-container")).toBeNull();
  });
});

describe("RelatedListSection — list-screen toolbar in tabs mode", () => {
  const addPosition = {
    kind: "navigate",
    id: "create",
    label: "Add position",
    screen: "position-create",
  } as const;

  test("hideTitle (tabs mode) still surfaces search, facets and a toolbarActions button", async () => {
    mount(
      {
        ...historySection,
        searchable: true,
        facets: [
          {
            field: "name",
            type: "select",
            label: "Name",
            options: [{ value: "Alice", label: "Alice" }],
          },
        ],
        toolbarActions: [
          {
            kind: "navigate",
            id: "create",
            label: "New notification",
            screen: "notification-create",
          },
        ],
      },
      { props: { hideTitle: true } },
    );

    await waitForRow("r1");
    expect(lastTableProps()?.filterFacets?.length).toBe(1);
    rtlScreen.getByTestId("render-list-toolbar-action-create");
  });

  test("a declared toolbarAction icon reaches the button even when the id derives none", async () => {
    mount(
      {
        ...historySection,
        toolbarActions: [
          {
            kind: "navigate",
            id: "notify",
            label: "Notify",
            screen: "notification-create",
            icon: "plus",
            style: "primary",
          },
        ],
      },
      { props: { hideTitle: true } },
    );

    await waitForRow("r1");
    const button = rtlScreen.getByTestId("render-list-toolbar-action-notify");
    expect(button.getAttribute("data-icon")).toBe("plus");
  });

  const leaseProps = { parentId: "lease-9", record: { id: "lease-9" }, featureName: "leases" };

  // With the default parentParam the prefill would be `{ id: "lease-9" }`, so the
  // second row proves that `params` replaces it rather than merging with it.
  test.each<[string, Partial<EditRelatedListSectionViewModel>]>([
    [
      "prefills the parent id under parentParam",
      { parentParam: "leaseId", toolbarActions: [addPosition] },
    ],
    [
      "maps the parent record through params, replacing the implicit prefill",
      { toolbarActions: [{ ...addPosition, params: { map: { leaseId: "id" } } }] },
    ],
  ])("clicking a toolbarAction navigates to its screen and %s", async (_name, overrides) => {
    const { nav, navigations, searchParams } = stubNav();
    mount({ ...historySection, ...overrides }, { nav, props: leaseProps });

    await clickCreateAndAwaitNavigation(navigations);

    expect(navigations[0]).toEqual({ screenId: "position-create" });
    expect(searchParams).toEqual([{ leaseId: "lease-9" }]);
  });

  test.each<[string, number]>([
    ["closed", 0],
    ["active", 1],
  ])("visible condition, parent record status %s → %d toolbar button", async (status, count) => {
    mount(
      {
        ...historySection,
        parentParam: "leaseId",
        toolbarActions: [{ ...addPosition, visible: { field: "status", eq: "active" } }],
      },
      { props: { ...leaseProps, record: { id: "lease-9", status } } },
    );

    await waitForRow("r1");
    expect(rtlScreen.queryAllByTestId("render-list-toolbar-action-create")).toHaveLength(count);
  });

  test("a reference facet loads options from the referenced entity and selecting one sends an id filter", async () => {
    const calls: Array<{ type: string; payload: unknown }> = [];
    const dispatcher = createMockDispatcher({
      query: async (type: string, payload: unknown) => {
        calls.push({ type, payload });
        const row =
          type === "orders:query:tenant:list"
            ? { id: "t1", name: "Acme" }
            : { id: "r1", name: "Alice" };
        return { isSuccess: true, data: { rows: [row], nextCursor: null } };
      },
    });
    mount(
      {
        ...historySection,
        facets: [
          {
            field: "name",
            type: "reference",
            label: "Tenant",
            entity: "tenant",
            labelField: "name",
          },
        ],
      },
      { dispatcher, props: { hideTitle: true } },
    );

    await waitForRow("r1");
    await waitFor(() => expect(lastTableProps()?.filterFacets?.[0]?.options).toHaveLength(1));
    expect(lastTableProps()?.filterFacets).toEqual([
      {
        field: "name",
        label: "Tenant",
        options: [{ value: "t1", label: "Acme" }],
        onSearchChange: expect.any(Function),
        searching: false,
      },
    ]);

    const countBeforeSelect = calls.length;
    await act(async () => {
      lastTableProps()?.onFilterChange?.("name", ["t1"]);
    });
    await waitFor(() => expect(calls.length).toBeGreaterThan(countBeforeSelect));
    const lastListCall = calls.findLast((c) => c.type === "orders:query:notifications:list");
    expect(lastListCall?.payload).toMatchObject({
      filters: [{ field: "name", op: "in", value: ["t1"] }],
    });
  });
});

const rentRows = [{ id: "item-7", name: "Rent 2024", amount: 1200 }];
const amountParams = { map: { itemId: "id", currentAmount: "amount" } };

describe("RelatedListSection — rowActions", () => {
  test("a row action dispatches the write-handler with the extracted payload, then refetches", async () => {
    const { dispatcher, writes, queryCount } = stubDispatcher();
    mount(historySection, { dispatcher });

    await waitForRow("r1");
    rtlScreen.getByTestId("action-resend-r1").click();

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({ type: "orders:write:resend", payload: { id: "r1" } });
    await waitFor(() => expect(queryCount()).toBe(2));
  });

  test("a navigate row action targets its screen and carries the row's values as search params", async () => {
    const { nav, navigations, searchParams } = stubNav();
    const adjust = {
      kind: "navigate",
      id: "adjust-rent",
      label: "actions.adjustRent",
      screen: "adjust-rent-form",
      params: amountParams,
    } as const;
    mount(positions({ rowActions: [adjust] }), {
      dispatcher: stubDispatcher(rentRows).dispatcher,
      nav,
    });

    await waitForRow("item-7");
    rtlScreen.getByTestId("action-adjust-rent-item-7").click();

    await waitFor(() => expect(navigations).toHaveLength(1));
    expect(navigations[0]).toEqual({ screenId: "adjust-rent-form" });
    expect(searchParams).toEqual([{ itemId: "item-7", currentAmount: "1200" }]);
  });

  const endItem = {
    id: "end-item",
    label: "actions.endItem",
    handler: "lease:write:end-item",
    payload: { pick: ["id"] },
    visible: { field: "status", eq: "active" },
  } as const;

  test("a row action with a visible condition renders only on the rows that satisfy it", async () => {
    const { dispatcher } = stubDispatcher([
      { id: "active-1", name: "Running", status: "active" },
      { id: "ended-1", name: "Closed", status: "ended" },
    ]);
    mount(positions({ rowActions: [endItem] }), { dispatcher });

    await waitForRow("ended-1");
    rtlScreen.getByTestId("action-end-item-active-1");
    expect(rtlScreen.queryByTestId("action-end-item-ended-1")).toBeNull();
  });

  test("the row action handed to the table carries an isVisible predicate derived from visible", async () => {
    const always = {
      id: "always",
      label: "actions.always",
      handler: "lease:write:always",
      payload: { pick: ["id"] },
    } as const;
    mount(positions({ rowActions: [endItem, always] }));

    await waitFor(() => expect(lastTableProps()?.rowActions).toBeDefined());
    const gated = lastTableProps()?.rowActions?.find((a) => a.id === "end-item");
    const ungated = lastTableProps()?.rowActions?.find((a) => a.id === "always");
    expect(gated?.isVisible?.({ id: "a", values: { status: "active" } })).toBe(true);
    expect(gated?.isVisible?.({ id: "b", values: { status: "ended" } })).toBe(false);
    expect(ungated?.isVisible).toBeUndefined();
  });
});

// RelatedListSection never renders the Drawer itself (require-cycle with
// kumiko-screen.tsx, which owns the shared Drawer state) — it only forwards
// a drawer-kind rowAction to the injected `onOpenDrawer` callback. This
// pins that hand-off, not the Drawer UI itself (covered by kumiko-screen's
// own tests).
describe("RelatedListSection — rowActions drawer-kind", () => {
  beforeEach(() => {
    resetDrawerActionWarningsForTests();
  });

  function mountDrawerAction(id: string, onOpenDrawer?: MountOptions["props"]) {
    const action = {
      kind: "drawer",
      id,
      label: "actions.adjustRent",
      screen: "adjust-rent-form",
      params: amountParams,
    } as const;
    mount(positions({ rowActions: [action] }), {
      dispatcher: stubDispatcher(rentRows).dispatcher,
      ...(onOpenDrawer && { props: onOpenDrawer }),
    });
  }

  test("clicking it calls onOpenDrawer with the action and the row's extracted values", async () => {
    const openDrawerCalls: unknown[][] = [];
    mountDrawerAction("adjust-rent", {
      onOpenDrawer: (action, initialValues) => openDrawerCalls.push([action, initialValues]),
    });

    await waitForRow("item-7");
    rtlScreen.getByTestId("action-adjust-rent-item-7").click();

    await waitFor(() => expect(openDrawerCalls).toHaveLength(1));
    expect(openDrawerCalls[0]).toEqual([
      expect.objectContaining({ id: "adjust-rent" }),
      { itemId: "item-7", currentAmount: 1200 },
    ]);
  });

  test("it is dropped (not rendered) when no onOpenDrawer is wired", async () => {
    mountDrawerAction("adjust-rent");

    await waitForRow("item-7");
    expect(rtlScreen.queryByTestId("action-adjust-rent-item-7")).toBeNull();
  });

  test("dropping it without onOpenDrawer logs a dev warning naming the action id", async () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    try {
      mountDrawerAction("adjust-rent-warn-only-2733");

      await waitForRow("item-7");
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0]?.[0]).toContain("adjust-rent-warn-only-2733");
    } finally {
      warnSpy.mockRestore();
    }
  });

  test("with onOpenDrawer wired it renders without a dev warning", async () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    try {
      mountDrawerAction("adjust-rent-warn-wired-2733", { onOpenDrawer: noop });

      await waitForRow("item-7");
      rtlScreen.getByTestId("action-adjust-rent-warn-wired-2733-item-7");
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe("RelatedListSection — truncation banner", () => {
  const oneRow = [{ id: "r1", name: "Alice" }];

  test("nextCursor !== null renders a truncation banner", async () => {
    mount(historySection, { dispatcher: stubDispatcher(oneRow, "cursor-abc").dispatcher });

    await waitForRow("r1");
    const banner = rtlScreen.getByTestId("related-list-truncated");
    expect(banner).toBeTruthy();
    // Proves {count} actually interpolates (single-brace, the renderer's own
    // i18n.tsx interpolate() syntax) rather than rendering as literal braces.
    expect(banner.textContent).toContain("Showing the first 1 entries.");
  });

  test.each<[string, string | null, { total?: number; omitCursor?: boolean }]>([
    ["nextCursor === null", null, {}],
    ["a handler that omits nextCursor, even at exactly one row", null, { omitCursor: true }],
    ["a cursor with a total the rows already cover", "cursor-abc", { total: 1 }],
  ])("%s renders no truncation banner", async (_name, cursor, envelope) => {
    mount(historySection, { dispatcher: stubDispatcher(oneRow, cursor, envelope).dispatcher });

    await waitForRow("r1");
    expect(rtlScreen.queryByTestId("related-list-truncated")).toBeNull();
  });

  test("the banner shows despite an active sort — a sorted truncated list is equally misleading", async () => {
    const rows = [
      { id: "r1", name: "Charlie", amount: 300 },
      { id: "r2", name: "Alice", amount: 100 },
    ];
    mount(
      positions({
        columns: [{ field: "amount", sortable: true }],
        defaultSort: { field: "amount", dir: "asc" },
      }),
      { dispatcher: stubDispatcher(rows, "cursor-abc").dispatcher },
    );

    await waitForRow("r1");
    rtlScreen.getByTestId("related-list-truncated");
  });
});

// A DataTable stub that renders the toolbarStart slot (carries the search
// Input) and filterFacets as one button per option, wired straight to
// onFilterChange/onFilterReset — enough to prove RelatedListSection resolves
// facets and wires search through RenderList, without the production
// DataTable's own facet-dropdown chrome.
const searchFacetDataTable: ComponentType<DataTableProps> = ({
  rows,
  toolbarStart,
  filterFacets,
  onFilterChange,
  onFilterReset,
}) => (
  <div>
    {toolbarStart}
    {(filterFacets ?? []).map((facet) => (
      <div key={facet.field}>
        {facet.options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            data-testid={`facet-${facet.field}-${opt.value}`}
            onClick={() => onFilterChange?.(facet.field, [opt.value])}
          >
            {opt.label}
          </button>
        ))}
      </div>
    ))}
    {onFilterReset !== undefined && (
      <button type="button" data-testid="filter-reset" onClick={onFilterReset}>
        Reset
      </button>
    )}
    <table>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} data-testid={`row-${row.id}`} />
        ))}
      </tbody>
    </table>
  </div>
);

// A dispatcher stub that genuinely filters a fixed row set by `payload.filter`
// (single eq clause), `payload.search` (substring on `name`) and
// `payload.filters` (facet membership) together, instead of returning canned
// rows: a test can tell a real payload from a stale one, and parentFilter is
// shown to compose with search and facets. Every payload is recorded.
function filteringDispatcher(rows: readonly Record<string, unknown>[]): {
  dispatcher: Dispatcher;
  payloads: Record<string, unknown>[];
} {
  const payloads: Record<string, unknown>[] = [];
  const dispatcher: Dispatcher = createMockDispatcher({
    query: async (_type: string, payload: unknown) => {
      const p = payload as {
        filter?: { field: string; op: "eq"; value: unknown };
        search?: string;
        filters?: readonly { field: string; op: "in"; value: readonly unknown[] }[];
      };
      payloads.push(p);
      let result = rows;
      if (p.filter !== undefined) {
        const { field, value } = p.filter;
        result = result.filter((r) => r[field] === value);
      }
      if (p.search !== undefined && p.search !== "") {
        const term = p.search.toLowerCase();
        result = result.filter((r) =>
          String(r["name"] ?? "")
            .toLowerCase()
            .includes(term),
        );
      }
      for (const f of p.filters ?? []) {
        result = result.filter((r) => f.value.includes(r[f.field]));
      }
      return { isSuccess: true, data: { rows: result, nextCursor: null } };
    },
  });
  return { dispatcher, payloads };
}

function mountFiltering(
  section: EditRelatedListSectionViewModel,
  rows: readonly Record<string, unknown>[],
  options: MountOptions = {},
) {
  const { dispatcher, payloads } = filteringDispatcher(rows);
  mount(section, { dispatcher, primitives: { DataTable: searchFacetDataTable }, ...options });
  return payloads;
}

async function searchForAli(payloads: readonly Record<string, unknown>[]): Promise<void> {
  fireEvent.change(rtlScreen.getByTestId("render-list-search"), { target: { value: "ali" } });
  await waitFor(() => expect(payloads.at(-1)?.["search"]).toBe("ali"), { timeout: 2000 });
}

const statusFacet = {
  field: "status",
  type: "select",
  label: "Status",
  options: [
    { value: "active", label: "Active" },
    { value: "ended", label: "Ended" },
  ],
} as const;

describe("RelatedListSection — search + facets", () => {
  const nameRows = [
    { id: "r1", name: "Alice" },
    { id: "r2", name: "Bob" },
  ];
  const contacts = positions({ title: "Contacts", query: "lease:query:contacts:list" });

  test.each<[string, boolean]>([
    ["stacked mode", false],
    ["tabs mode (hideTitle)", true],
  ])("searchable, %s: typing sends payload.search and narrows the rows", async (_name, hide) => {
    const payloads = mountFiltering({ ...contacts, searchable: true }, nameRows, {
      ...(hide && { props: { hideTitle: true } }),
    });

    await waitForRow("r1");
    rtlScreen.getByTestId("row-r2");
    await searchForAli(payloads);

    await waitFor(() => expect(rtlScreen.queryByTestId("row-r2")).toBeNull());
    rtlScreen.getByTestId("row-r1");
  });

  test("without searchable there is no search input and no payload carries a search key", async () => {
    const payloads = mountFiltering(contacts, nameRows);

    await waitForRow("r1");
    expect(rtlScreen.queryByTestId("render-list-search")).toBeNull();
    for (const p of payloads) {
      expect("search" in p).toBe(false);
    }
  });

  test("select facet: clicking an option filters payload and rows, resetting clears both", async () => {
    const payloads = mountFiltering(
      positions({ columns: [{ field: "name" }, { field: "status" }], facets: [statusFacet] }),
      [
        { id: "active-1", name: "Running", status: "active" },
        { id: "ended-1", name: "Closed", status: "ended" },
      ],
    );

    await waitForRow("active-1");
    rtlScreen.getByTestId("row-ended-1");
    fireEvent.click(rtlScreen.getByTestId("facet-status-active"));

    await waitFor(() => expect(rtlScreen.queryByTestId("row-ended-1")).toBeNull());
    rtlScreen.getByTestId("row-active-1");
    expect(payloads.at(-1)?.["filters"]).toEqual([
      { field: "status", op: "in", value: ["active"] },
    ]);

    fireEvent.click(rtlScreen.getByTestId("filter-reset"));

    await waitForRow("ended-1");
    rtlScreen.getByTestId("row-active-1");
    expect(payloads.at(-1)?.["filters"]).toBeUndefined();
  });

  test("boolean facet: selecting a value sends a real boolean and narrows the rows", async () => {
    const payloads = mountFiltering(
      positions({
        title: "Invoices",
        query: "lease:query:invoices:list",
        columns: [{ field: "name" }, { field: "paid" }],
        facets: [
          { field: "paid", type: "boolean", label: "Paid", trueLabel: "Yes", falseLabel: "No" },
        ],
      }),
      [
        { id: "paid-1", name: "Invoice A", paid: true },
        { id: "unpaid-1", name: "Invoice B", paid: false },
      ],
    );

    await waitForRow("paid-1");
    rtlScreen.getByTestId("row-unpaid-1");
    fireEvent.click(rtlScreen.getByTestId("facet-paid-true"));

    await waitFor(() => expect(rtlScreen.queryByTestId("row-unpaid-1")).toBeNull());
    rtlScreen.getByTestId("row-paid-1");
    expect(payloads.at(-1)?.["filters"]).toEqual([{ field: "paid", op: "in", value: [true] }]);
  });
});

describe("RelatedListSection — parentFilter", () => {
  const rows = [
    { id: "r1", parentId: "order-1", name: "Alice", status: "active" },
    { id: "r2", parentId: "order-1", name: "Bob", status: "ended" },
    { id: "r3", parentId: "order-2", name: "Carol", status: "active" },
  ];
  const section = positions({
    query: "orders:query:items:list",
    columns: [{ field: "name" }, { field: "status" }],
    parentFilter: { field: "parentId" },
    pageSize: 25,
    searchable: true,
    facets: [statusFacet],
  });
  const ownOrder = { field: "parentId", op: "eq", value: "order-1" };

  test("sends payload.filter eq parentId (no top-level parent key) and renders only its rows", async () => {
    const payloads = mountFiltering(section, rows);

    await waitForRow("r1");
    rtlScreen.getByTestId("row-r2");
    expect(rtlScreen.queryByTestId("row-r3")).toBeNull();

    expect(payloads[0]).toEqual({ filter: ownOrder, limit: 25 });
    expect(payloads[0]?.["id"]).toBeUndefined();
    expect(payloads[0]?.["parentId"]).toBeUndefined();
  });

  test("typing a search term keeps payload.filter and narrows via payload.search together", async () => {
    const payloads = mountFiltering(section, rows);

    await waitForRow("r1");
    await searchForAli(payloads);

    expect(payloads.at(-1)?.["filter"]).toEqual(ownOrder);
    await waitFor(() => expect(rtlScreen.queryByTestId("row-r2")).toBeNull());
    rtlScreen.getByTestId("row-r1");
  });

  test("selecting a facet leaves payload.filter unchanged and adds payload.filters", async () => {
    const payloads = mountFiltering(section, rows);

    await waitForRow("r1");
    fireEvent.click(rtlScreen.getByTestId("facet-status-active"));

    await waitFor(() => expect(rtlScreen.queryByTestId("row-r2")).toBeNull());
    rtlScreen.getByTestId("row-r1");
    expect(payloads.at(-1)?.["filter"]).toEqual(ownOrder);
    expect(payloads.at(-1)?.["filters"]).toEqual([
      { field: "status", op: "in", value: ["active"] },
    ]);
  });

  test("a toolbarAction without params prefills the parent id under parentFilter.field", async () => {
    const { nav, navigations, searchParams } = stubNav();
    const create = {
      kind: "navigate",
      id: "create",
      label: "Add position",
      screen: "item-create",
    } as const;
    mount(
      { ...section, toolbarActions: [create] },
      { dispatcher: filteringDispatcher(rows).dispatcher, nav },
    );

    await clickCreateAndAwaitNavigation(navigations);

    expect(searchParams).toEqual([{ parentId: "order-1" }]);
  });
});

// Same findEditScreenFor/buildDefaultEditRowAction resolution as
// entityList/projectionList, driven by rowClick.entity and rowClick.idColumn.
describe("RelatedListSection — default edit row action", () => {
  function leaseSchema(roles?: readonly string[]): FeatureSchema {
    const editScreen: EntityEditScreenDefinition = {
      id: "lease:screen:item-edit",
      type: "entityEdit",
      entity: "item",
      layout: { sections: [{ columns: 1, fields: ["name"] }] },
      ...(roles !== undefined && { access: { roles } }),
    };
    return { featureName: "lease", entities: {}, screens: [editScreen] };
  }

  const withRowClick = positions({ rowClick: { entity: "item" } });

  test("adds a default edit action when rowClick.entity resolves an entityEdit screen", async () => {
    const { nav, navigations } = stubNav();
    mount(withRowClick, { features: [leaseSchema()], nav });

    await waitForRow("r1");
    const editButton = rtlScreen.getByTestId("action-edit-r1");
    expect(editButton.textContent).toBe("Edit");

    fireEvent.click(editButton);
    await waitFor(() => expect(navigations).toHaveLength(1));
    expect(navigations[0]).toEqual({ screenId: "item-edit", entityId: "r1" });
  });

  test("a declared rowAction with id 'edit' wins — no doubling", async () => {
    const custom = {
      kind: "navigate",
      id: "edit",
      label: "custom-edit",
      screen: "item-edit",
    } as const;
    mount({ ...withRowClick, rowActions: [custom] }, { features: [leaseSchema()] });

    await waitForRow("r1");
    expect(rtlScreen.queryAllByTestId("action-edit-r1")).toHaveLength(1);
    expect(rtlScreen.getByTestId("action-edit-r1").textContent).toBe("custom-edit");
  });

  test.each<[string, EditRelatedListSectionViewModel, FeatureSchema]>([
    ["no rowClick.entity", { ...withRowClick, rowClick: undefined }, leaseSchema()],
    ["access denied to the entityEdit screen", withRowClick, leaseSchema(["admin"])],
  ])("%s → no default edit action", async (_name, section, schema) => {
    mount(section, { features: [schema] });

    await waitForRow("r1");
    expect(rtlScreen.queryByTestId("action-edit-r1")).toBeNull();
  });
});

describe("RelatedListSection — sortable column over a declared entity", () => {
  test("a sortable column keeps its flag on a source field that omits the sortable key", async () => {
    const item = createEntity({
      name: "item",
      table: "Items",
      fields: { dueDate: createDateField() },
    });
    mount(positions({ entity: "lease:item", columns: [{ field: "dueDate", sortable: true }] }), {
      features: [{ featureName: "lease", entities: { item }, screens: [] }],
    });

    await waitForRow("r1");
    const sortable = (lastTableProps()?.columns ?? []).map((c) => [c.field, c.sortable]);
    expect(Object.fromEntries(sortable)).toEqual({ dueDate: true });
  });
});
