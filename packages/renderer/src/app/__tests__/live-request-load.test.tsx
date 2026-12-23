// Budget: how many HTTP requests ONE foreign update of one visible row costs on mounted screens.
// The dispatcher is a counting fake with both query() and queryBatch(); a batch is one request.
// Time is fake, so every wait is an exact advance of the clock.

import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { act, cleanup, render as rtlRender } from "@testing-library/react";
import { type ComponentType, Profiler, type ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { UserRolesProvider } from "../../context/user-roles-context.tsx";
import type { QueryResult } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  DashboardBodyProvider,
  type LiveEventSubscriber,
  LiveEventsProvider,
} from "../../index.ts";
import { type DataTableProps, PrimitivesProvider } from "../../primitives.tsx";
import { createMockDispatcher, createStubNav, createStubPrimitives } from "../../testing.ts";
import { render as renderWeb } from "../../web/__tests__/test-utils.tsx";
import { WebDashboardBody } from "../../web/app/dashboard-body.tsx";
import { AppFeaturesProvider } from "../app-features-context.tsx";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import { NavProvider } from "../nav.tsx";

const ENTITY = "order";
// Longer than any scheduler window, shorter than any polling interval a screen could declare.
const SETTLE_MS = 10_000;
const STEP_MS = 250;

type Call = { readonly type: string; readonly payload: unknown };

type Load = {
  readonly queries: Call[];
  readonly batches: Call[][];
  readonly commits: { count: number };
};

function newLoad(): Load {
  return { queries: [], batches: [], commits: { count: 0 } };
}

function clearLoad(load: Load): void {
  load.queries.length = 0;
  load.batches.length = 0;
  load.commits.count = 0;
}

// A request is one query() call or one queryBatch() call, however many queries the batch carries.
function requestsOf(load: Load): number {
  return load.queries.length + load.batches.length;
}

function countingDispatcher(
  load: Load,
  respond: (type: string, payload: unknown) => QueryResult<unknown>,
) {
  return createMockDispatcher({
    query: async (type, payload) => {
      load.queries.push({ type, payload });
      return respond(type, payload);
    },
    queryBatch: async (queries) => {
      load.batches.push(queries.map((query) => ({ type: query.type, payload: query.payload })));
      return queries.map((query) => respond(query.type, query.payload));
    },
  });
}

function createLiveFeed(): {
  readonly subscribe: LiveEventSubscriber;
  readonly emitUpdate: (entity: string, id: string) => void;
  readonly listenerCount: () => number;
} {
  const listeners = new Map<string, Set<Parameters<LiveEventSubscriber>[1]>>();
  return {
    subscribe: (entity, listener) => {
      const set = listeners.get(entity) ?? new Set();
      listeners.set(entity, set);
      set.add(listener);
      return () => set.delete(listener);
    },
    emitUpdate: (entity, id) => {
      for (const listener of [...(listeners.get(entity) ?? [])]) {
        listener({
          type: entity,
          data: {
            id,
            aggregateType: entity,
            eventType: "updated",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        });
      }
    },
    listenerCount: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

async function advance(ms: number): Promise<void> {
  for (let elapsed = 0; elapsed < ms; elapsed += STEP_MS) {
    await act(async () => {
      jest.advanceTimersByTime(STEP_MS);
    });
  }
}

const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const RowsTable: ComponentType<DataTableProps> = (props) => (
  <ul>
    {props.rows.map((row) => (
      <li key={String(row["id"])}>{String(row["id"])}</li>
    ))}
  </ul>
);

const stubPrimitives = createStubPrimitives({
  Button: noop,
  Banner: passChildren,
  Field: passChildren,
  Input: noop,
  DataTable: RowsTable,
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

function appShell(options: {
  readonly load: Load;
  readonly feed: ReturnType<typeof createLiveFeed>;
  readonly dispatcher: ReturnType<typeof createMockDispatcher>;
  readonly features: readonly FeatureSchema[];
  readonly routeScreenId: string;
  readonly children: ReactNode;
}): ReactNode {
  const { load, feed, dispatcher, features, routeScreenId, children } = options;
  return (
    <Profiler
      id="screen"
      onRender={() => {
        load.commits.count += 1;
      }}
    >
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en-US" })}
        fallbackBundles={[kumikoDefaultTranslations]}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <AppFeaturesProvider features={features}>
            <LiveEventsProvider value={feed.subscribe}>
              <UserRolesProvider roles={["Admin"]}>
                <NavProvider value={createStubNav({ route: { screenId: routeScreenId } })}>
                  <PrimitivesProvider value={stubPrimitives}>{children}</PrimitivesProvider>
                </NavProvider>
              </UserRolesProvider>
            </LiveEventsProvider>
          </AppFeaturesProvider>
        </DispatcherProvider>
      </LocaleProvider>
    </Profiler>
  );
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

// ---------------------------------------------------------------------------
// (a) entityList: 3 named filters with counts, 2 counted facets, totals row, summary row, decoration
// ---------------------------------------------------------------------------

const selectField = (options: readonly string[]) => ({
  type: "select",
  options,
  filterable: true,
  required: false,
});

const listSchema = {
  featureName: "shop",
  entities: {
    [ENTITY]: {
      name: ENTITY,
      fields: {
        title: {
          type: "text",
          maxLength: 100,
          required: false,
          searchable: false,
          sortable: false,
        },
        status: selectField(["open", "paid", "void"]),
        priority: selectField(["low", "high"]),
        amount: { type: "number", required: false, sortable: false },
      },
    },
  },
  screens: [
    {
      id: "order-list",
      type: "entityList",
      entity: ENTITY,
      columns: ["title", "status", "priority", "amount"],
      facets: {
        status: { display: "chips", showCounts: true },
        priority: { display: "chips", showCounts: true },
      },
      namedFilters: [
        { id: "open-orders", label: "Open" },
        { id: "big-orders", label: "Big" },
        { id: "late-orders", label: "Late" },
      ],
      namedFilterFacet: { display: "chips", showCounts: true },
      table: {
        totals: [{ field: "amount", kind: "sum" }],
        summaryRow: { query: "shop:query:order:summary" },
      },
      rowDecoration: { query: "shop:query:order:decorations" },
    },
  ],
} as unknown as FeatureSchema;

function idsIn(payload: Record<string, unknown>): readonly string[] | undefined {
  const filters = payload["filters"];
  if (!Array.isArray(filters)) return undefined;
  for (const filter of filters) {
    if (isPlainObject(filter) && filter["field"] === "id" && Array.isArray(filter["value"])) {
      return filter["value"].filter((value): value is string => typeof value === "string");
    }
  }
  return undefined;
}

const ORDER_ROWS = ["o1", "o2", "o3"].map((id) => ({
  id,
  version: 1,
  title: `Order ${id}`,
  status: "open",
  priority: "low",
  amount: 100,
}));

function listAnswer(type: string, payload: unknown): QueryResult<unknown> {
  const body = isPlainObject(payload) ? payload : {};
  if (type.endsWith(":summary")) {
    return { isSuccess: true, data: { items: [{ label: "Open", value: 3 }] } };
  }
  if (type.endsWith(":decorations")) {
    const ids = Array.isArray(body["ids"]) ? body["ids"] : [];
    return { isSuccess: true, data: { rows: ids.map((id) => ({ id, flag: "x" })) } };
  }
  const aggregate = body["aggregate"];
  if (isPlainObject(aggregate)) {
    const groups =
      aggregate["groupBy"] === undefined
        ? [{ key: null, count: ORDER_ROWS.length, measures: [300] }]
        : [
            { key: "open", count: 3, measures: [] },
            { key: "paid", count: 0, measures: [] },
          ];
    return { isSuccess: true, data: { groups } };
  }
  const wanted = idsIn(body);
  if (wanted !== undefined) {
    return { isSuccess: true, data: { rows: ORDER_ROWS.filter((row) => wanted.includes(row.id)) } };
  }
  return {
    isSuccess: true,
    data: { rows: ORDER_ROWS, nextCursor: null, total: ORDER_ROWS.length },
  };
}

describe("live request load: one foreign update of one visible row", () => {
  test("entityList with named filter counts, counted facets, totals and row decoration", async () => {
    const load = newLoad();
    const feed = createLiveFeed();
    const dispatcher = countingDispatcher(load, listAnswer);
    await act(async () => {
      rtlRender(
        appShell({
          load,
          feed,
          dispatcher,
          features: [listSchema],
          routeScreenId: "shop:order-list",
          children: <KumikoScreen schema={listSchema} qn="shop:screen:order-list" />,
        }),
      );
    });
    await advance(SETTLE_MS);
    expect(requestsOf(load)).toBe(9);
    clearLoad(load);

    await act(async () => feed.emitUpdate(ENTITY, "o1"));
    await advance(SETTLE_MS);
    // The row patch, and one batch with every count and total.
    expect(requestsOf(load)).toBe(2);
  });

  test("a changed record that is no row of the list asks once for every row's decoration again", async () => {
    const load = newLoad();
    const feed = createLiveFeed();
    const dispatcher = countingDispatcher(load, listAnswer);
    await act(async () => {
      rtlRender(
        appShell({
          load,
          feed,
          dispatcher,
          features: [listSchema],
          routeScreenId: "shop:order-list",
          children: <KumikoScreen schema={listSchema} qn="shop:screen:order-list" />,
        }),
      );
    });
    await advance(SETTLE_MS);
    clearLoad(load);

    await act(async () => feed.emitUpdate(ENTITY, "elsewhere"));
    await advance(SETTLE_MS);
    const decorations = [...load.queries, ...load.batches.flat()].filter((call) =>
      isPlainObject(call.payload) ? Array.isArray(call.payload["ids"]) : false,
    );
    expect(decorations.map((call) => call.payload)).toEqual([
      expect.objectContaining({ ids: ORDER_ROWS.map((row) => row.id) }),
    ]);
    // The ids probe, the decoration, and one batch with every count and total.
    expect(requestsOf(load)).toBe(3);
  });

  test("projectionDetail, live, with two relatedList sections whose answers do not change", async () => {
    const load = newLoad();
    const feed = createLiveFeed();
    const dispatcher = countingDispatcher(load, (type) =>
      type === DETAIL_QUERY
        ? { isSuccess: true, data: { id: "o1", name: "Order one" } }
        : { isSuccess: true, data: { rows: [{ id: "n1", text: "same" }], nextCursor: null } },
    );
    await act(async () => {
      rtlRender(
        appShell({
          load,
          feed,
          dispatcher,
          features: [detailSchema],
          routeScreenId: "app:order-detail",
          children: (
            <KumikoScreen schema={detailSchema} qn="app:screen:order-detail" entityId="o1" />
          ),
        }),
      );
    });
    await advance(SETTLE_MS);
    expect(load.queries.map((call) => call.type).sort()).toEqual(
      [DETAIL_QUERY, NOTES_QUERY, TASKS_QUERY].sort(),
    );
    clearLoad(load);

    await act(async () => feed.emitUpdate(ENTITY, "o1"));
    await advance(SETTLE_MS);
    // Only the record is asked; an unchanged answer reloads no list.
    expect(requestsOf(load)).toBe(1);
  });

  test("dashboard with four live panels on the same entity and different queries", async () => {
    const load = newLoad();
    const feed = createLiveFeed();
    const dispatcher = countingDispatcher(load, dashboardAnswer);
    await act(async () => {
      renderWeb(
        <Profiler
          id="screen"
          onRender={() => {
            load.commits.count += 1;
          }}
        >
          <DispatcherProvider dispatcher={dispatcher}>
            <AppFeaturesProvider features={[dashboardSchema]}>
              <LiveEventsProvider value={feed.subscribe}>
                <DashboardBodyProvider value={WebDashboardBody}>
                  <KumikoScreen schema={dashboardSchema} qn="shop:screen:board" />
                </DashboardBodyProvider>
              </LiveEventsProvider>
            </AppFeaturesProvider>
          </DispatcherProvider>
        </Profiler>,
      );
    });
    await advance(SETTLE_MS);
    expect(requestsOf(load)).toBe(4);
    clearLoad(load);

    await act(async () => feed.emitUpdate(ENTITY, "o1"));
    await advance(SETTLE_MS);
    expect(requestsOf(load)).toBe(1);
  });
});

const dashboardSchema = {
  featureName: "shop",
  entities: {},
  screens: [
    {
      id: "board",
      type: "dashboard",
      panels: [
        {
          kind: "stat",
          id: "open-count",
          label: "Open",
          query: "shop:query:order:open-count",
          valueField: "count",
        },
        {
          kind: "stat",
          id: "revenue",
          label: "Revenue",
          query: "shop:query:order:revenue",
          valueField: "amount",
        },
        {
          kind: "list",
          id: "recent",
          label: "Recent",
          query: "shop:query:order:recent",
          columns: ["title"],
        },
        {
          kind: "feed",
          id: "activity",
          label: "Activity",
          query: "shop:query:order:activity",
        },
      ],
    },
  ],
} as unknown as FeatureSchema;

function dashboardAnswer(type: string): QueryResult<unknown> {
  if (type.endsWith(":open-count")) return { isSuccess: true, data: { count: 3 } };
  if (type.endsWith(":revenue")) return { isSuccess: true, data: { amount: 300 } };
  if (type.endsWith(":recent")) {
    return { isSuccess: true, data: { rows: [{ id: "o1", title: "Order o1" }], nextCursor: null } };
  }
  return { isSuccess: true, data: { rows: [{ primary: "o1 changed" }] } };
}

const DETAIL_QUERY = "app:query:order-detail";
const NOTES_QUERY = "app:query:order-notes";
const TASKS_QUERY = "app:query:order-tasks";

const detailSchema = {
  featureName: "app",
  entities: {},
  queryLiveEntities: { [DETAIL_QUERY]: [ENTITY] },
  screens: [
    {
      id: "order-detail",
      type: "projectionDetail",
      query: DETAIL_QUERY,
      live: true,
      layout: {
        sections: [
          { title: "Info", fields: ["name"] },
          {
            kind: "relatedList",
            title: "Notes",
            query: NOTES_QUERY,
            parentParam: "orderId",
            columns: ["text"],
          },
          {
            kind: "relatedList",
            title: "Tasks",
            query: TASKS_QUERY,
            parentParam: "orderId",
            columns: ["text"],
          },
        ],
      },
    },
  ],
} as unknown as FeatureSchema;
