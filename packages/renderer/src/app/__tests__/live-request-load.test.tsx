// Budget: how many HTTP requests ONE foreign update of one visible row costs on mounted screens.
// The server counts query() and queryBatch() calls; a batch is one request. Time is fake, so every
// wait is an exact advance of the clock.

import { describe, expect, test } from "bun:test";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { QueryResult } from "../../headless/index.ts";
import { DashboardBodyProvider, LiveEventsProvider } from "../../index.ts";
import { act } from "../../web/__tests__/test-utils.tsx";
import { WebDashboardBody } from "../../web/app/dashboard-body.tsx";
import { advance, createLiveFeed, fakeClock, idsOfInFilter } from "./_list-rows-stage.tsx";
import {
  detailScreen,
  listScreen,
  type ScreenSetup,
  shown,
  showScreen,
  textField,
} from "./_screen-stage.tsx";

fakeClock();

const ENTITY = "order";
// Longer than any scheduler window, shorter than any polling interval a screen could declare.
const SETTLE_MS = 10_000;
const STEP_MS = 250;
async function settleScreen(): Promise<void> {
  for (let elapsed = 0; elapsed < SETTLE_MS; elapsed += STEP_MS) await advance(STEP_MS);
}

type Answer = (type: string, payload: Readonly<Record<string, unknown>>) => unknown;

/** Mounts the screen until it is quiet, then updates one order and waits for quiet again. */
async function requestsAround(
  definition: ScreenDefinition,
  dataFor: Answer,
  setup: ScreenSetup,
  changedId = "o1",
) {
  const feed = createLiveFeed();
  /** One entry per request, naming the queries it carries. */
  const requests: string[][] = [];
  const answer = (type: string, payload: unknown): QueryResult<unknown> => ({
    isSuccess: true,
    data: dataFor(type, Object(payload)),
  });
  showScreen(definition, {
    roles: ["Admin"],
    ...setup,
    server: {
      query: async (type, payload) => {
        requests.push([type]);
        return answer(type, payload);
      },
      queryBatch: async (queries) => {
        requests.push(queries.map(({ type }) => type));
        return queries.map(({ type, payload }) => answer(type, payload));
      },
    },
    frame: (view) => (
      <LiveEventsProvider value={feed.subscribe}>
        <DashboardBodyProvider value={WebDashboardBody}>{view}</DashboardBodyProvider>
      </LiveEventsProvider>
    ),
  });
  await settleScreen();
  const atMount = requests.splice(0);
  await act(async () => feed.emit({ entity: ENTITY, id: changedId }));
  await settleScreen();
  return { atMount, afterUpdate: requests };
}

describe("one foreign update of one visible row", () => {
  test.each<[string, string, number, readonly (readonly string[])[]]>([
    ["a visible row: the row patch and one batch with every count and total", "o1", 2, []],
    [
      "a changed record that is no row of the list asks once for every row's decoration again",
      "elsewhere",
      // The ids probe, the decoration, and one batch with every count and total.
      3,
      [["o1", "o2", "o3"]],
    ],
  ])(
    "list with counts, facets, totals, summary row and decoration, %s",
    async (_case, changedId, requestCount, decoratedAgain) => {
      const decorated: unknown[] = [];
      const select = (...options: string[]) =>
        ({ type: "select", options, filterable: true, required: false }) as const;
      const counted = { display: "chips", showCounts: true } as const;
      const orders = ["o1", "o2", "o3"].map((id) => ({ id, version: 1, title: `Order ${id}` }));
      const answers: Answer = (type, payload) => {
        if (type.endsWith(":summary")) return { items: [{ label: "Open", value: 3 }] };
        if (type.endsWith(":decorations")) {
          decorated.push(payload["ids"]);
          return { rows: [payload["ids"]].flat().map((id) => ({ id, flag: "x" })) };
        }
        if (payload["aggregate"] !== undefined) {
          return { groups: [{ key: "open", count: 3, measures: [300] }] };
        }
        const wanted = idsOfInFilter(payload);
        const rows = wanted ? orders.filter(({ id }) => wanted.includes(id)) : orders;
        return { rows, nextCursor: null, total: orders.length };
      };
      const definition = listScreen({
        entity: ENTITY,
        columns: ["title", "status", "priority", "amount"],
        facets: { status: counted, priority: counted },
        namedFilters: [
          { id: "open-orders", label: "Open" },
          { id: "big-orders", label: "Big" },
          { id: "late-orders", label: "Late" },
        ],
        namedFilterFacet: counted,
        table: {
          totals: [{ field: "amount", kind: "sum" }],
          summaryRow: { query: "app:query:order:summary" },
        },
        rowDecoration: { query: "app:query:order:decorations" },
      });
      const setup: ScreenSetup = {
        entity: {
          fields: {
            title: textField,
            status: select("open", "paid", "void"),
            priority: select("low", "high"),
            amount: { type: "number", required: false, sortable: false },
          },
        },
      };
      const { atMount, afterUpdate } = await requestsAround(definition, answers, setup, changedId);

      expect(atMount).toHaveLength(9);
      expect(afterUpdate).toHaveLength(requestCount);
      expect(decorated.slice(1)).toEqual([...decoratedAgain]);
      expect(shown.table?.rows.map(({ id }) => id)).toEqual(["o1", "o2", "o3"]);
    },
  );

  test("live detail page with two related lists whose answers do not change", async () => {
    const [record, notes, tasks] = ["order-detail", "order-notes", "order-tasks"].map(
      (name) => `app:query:${name}`,
    ) as [string, string, string];
    const related = (title: string, query: string) =>
      ({ kind: "relatedList", title, query, parentParam: "orderId", columns: ["text"] }) as const;
    const { atMount, afterUpdate } = await requestsAround(
      detailScreen({
        query: record,
        layout: {
          sections: [
            { title: "Info", fields: ["name"] },
            related("Notes", notes),
            related("Tasks", tasks),
          ],
        },
      }),
      (type) =>
        type === record
          ? { id: "o1", name: "Order one" }
          : { rows: [{ id: "n1", text: "same" }], nextCursor: null },
      { entityId: "o1", feature: { queryLiveEntities: { [record]: [ENTITY] } } },
    );

    expect(atMount.sort()).toEqual([[record], [notes], [tasks]]);
    // Only the record is asked; an unchanged answer reloads no list.
    expect(afterUpdate).toEqual([[record]]);
  });

  test("dashboard with four live panels on the same entity and different queries", async () => {
    const query = (name: string) => `app:query:order:${name}`;
    const answers: Readonly<Record<string, unknown>> = {
      [query("open-count")]: { count: 3 },
      [query("revenue")]: { amount: 300 },
      [query("recent")]: { rows: [{ id: "o1", title: "Order o1" }], nextCursor: null },
      [query("activity")]: { rows: [{ primary: "o1 changed" }] },
    };
    const { atMount, afterUpdate } = await requestsAround(
      {
        id: "board",
        type: "dashboard",
        panels: [
          {
            kind: "stat",
            id: "open",
            label: "Open",
            query: query("open-count"),
            valueField: "count",
          },
          {
            kind: "stat",
            id: "revenue",
            label: "Revenue",
            query: query("revenue"),
            valueField: "amount",
          },
          {
            kind: "list",
            id: "recent",
            label: "Recent",
            query: query("recent"),
            columns: ["title"],
          },
          { kind: "feed", id: "activity", label: "Activity", query: query("activity") },
        ],
      },
      (type) => answers[type],
      {},
    );

    expect(atMount).toHaveLength(4);
    expect(afterUpdate).toHaveLength(1);
  });
});
