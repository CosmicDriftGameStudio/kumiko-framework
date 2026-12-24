// Small hooks and payload builders beside a list: totals, counts, the summary row, range bounds.

import { describe, expect, test } from "bun:test";
import { TENANT_CURRENCY_CONFIG_KEY } from "@cosmicdrift/kumiko-types/fields";
import type {
  EditRelatedListSection,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-types/screen";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { QueryResult } from "../../headless/index.ts";
import type { ListUrlStateApi } from "../../hooks/use-list-url-state.ts";
import { createMockDispatcher, waitFor } from "../../web/__tests__/test-utils.tsx";
import { namedFilterCountPayload } from "../named-filter-facet.ts";
import { useEntityRangeFacets } from "../use-entity-range-facets.ts";
import { parseSummaryItems, summaryRowPayload } from "../use-list-summary-row.ts";
import { useListTotal } from "../use-list-total.ts";
import { useNamedFilterQueue } from "../use-named-filter-queue.ts";
import { useRelatedListTabCounts } from "../use-related-list-tab-counts.ts";
import { failedWrite, listScreen } from "./_screen-stage.tsx";

const translate = (key: string) => key;

/** Runs the hook against a server that answers every query from its type. */
function runHook<Value>(
  useValue: () => Value,
  answer: (type: string) => QueryResult<unknown>,
  canBatch = false,
) {
  /** One entry per request, naming the queries it carries. */
  const requests: string[][] = [];
  const dispatcher = createMockDispatcher({
    query: async (type) => {
      requests.push([type]);
      return answer(type);
    },
    ...(canBatch && {
      queryBatch: async (queries) => {
        requests.push(queries.map(({ type }) => type));
        return queries.map(({ type }) => answer(type));
      },
    }),
  });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
  );
  return { requests, ...renderHook(useValue, { wrapper }) };
}

describe("useListTotal", () => {
  const listQuery = "ops:query:list";

  test("returns the total the list query answers", async () => {
    const answer = () => ({ isSuccess: true, data: { total: 7 } }) as const;
    const { result } = runHook(() => useListTotal(listQuery, {}), answer);
    await waitFor(() => expect(result.current).toBe(7));
  });

  test("a failed query gives undefined", async () => {
    const { result, requests } = runHook(
      () => useListTotal(listQuery, {}),
      () => failedWrite,
    );
    await waitFor(() => expect(requests).toEqual([[listQuery]]));
    expect(result.current).toBeUndefined();
  });

  test("without a query nothing is asked", () => {
    const { result, requests } = runHook(
      () => useListTotal(undefined, {}),
      () => failedWrite,
    );
    expect(result.current).toBeUndefined();
    expect(requests).toEqual([]);
  });

  test("the payload keeps the fixed screen filter and asks for one row plus the total", () => {
    const narrowing = { filter: { state: "open" }, search: "x" };
    const paging = { limit: 50, sort: "title", sortDirection: "asc", offset: 50 };
    const payload = namedFilterCountPayload({ ...narrowing, ...paging });
    expect(payload).toEqual({ ...narrowing, limit: 1, totalCount: true });
  });
});

describe("related list tab counts", () => {
  const queries = ["app:query:note:list", "app:query:file:list", "app:query:task:list"];
  const sections = queries.map(
    (query): EditRelatedListSection => ({
      kind: "relatedList",
      id: query,
      title: query,
      query,
      parentParam: "orderId",
      columns: ["text"],
      count: true,
    }),
  );

  test.each([
    ["all in one request when the dispatcher can batch", true, [queries]],
    ["one request per tab without queryBatch", false, queries.map((query) => [query])],
  ])("%s", async (_what, canBatch, expectedRequests) => {
    const { result, requests } = runHook(
      () => useRelatedListTabCounts({ sections, parentId: "o1" }),
      (type) => ({ isSuccess: true, data: { total: queries.indexOf(type) } }),
      canBatch,
    );
    await waitFor(() =>
      expect(result.current).toEqual({
        "app:query:note:list": 0,
        "app:query:file:list": 1,
        "app:query:task:list": 2,
      }),
    );
    expect(requests).toEqual(expectedRequests);
  });
});

describe("money range facet bounds", () => {
  const range = { display: "range" } as const;
  function rangeBounds(defaultCurrency: string, tenantCurrency: string) {
    const config = { [TENANT_CURRENCY_CONFIG_KEY]: { value: tenantCurrency } };
    const { result } = runHook(
      () =>
        useEntityRangeFacets({
          fields: {
            price: { type: "money" },
            fee: { type: "money", currency: { kind: "tenant" } },
            deposit: { type: "money", currency: { kind: "literal", code: "BHD" } },
          },
          screen: listScreen({ facets: { price: range, fee: range, deposit: range } }),
          featureName: "shop",
          defaultCurrency,
          translate,
          urlState: {
            filters: { "price.min": ["1000"], "fee.min": ["2"], "deposit.min": ["3"] },
            setFilter: () => {},
          },
        }),
      (type) => ({ isSuccess: true, data: type === "config:query:values" ? config : {} }),
    );
    return () =>
      Object.fromEntries(result.current.rangeFilters.map(({ field, value }) => [field, value]));
  }

  test("scale by the entity default, the tenant and the literal currency", async () => {
    const bounds = rangeBounds("JPY", "KWD");
    await waitFor(() => expect(bounds()).toEqual({ price: 1000, fee: 2000, deposit: 3000 }));
  });

  test("a tenant-currency bound waits for the tenant currency instead of guessing", async () => {
    const bounds = rangeBounds("EUR", "JPY");
    expect(bounds()).toEqual({ price: 100000, deposit: 3000 });
    await waitFor(() => expect(bounds()).toEqual({ price: 100000, fee: 2, deposit: 3000 }));
  });
});

describe("empty state of a named filter", () => {
  const definition: EntityListScreenDefinition = listScreen({
    namedFilters: [{ id: "open", label: "Open", emptyState: { title: "empty.title" } }],
    defaultNamedFilter: "open",
  });
  function emptyStateFor(namedFilter: string | undefined) {
    const chosen: (string | undefined)[] = [];
    const urlState = {
      q: "",
      namedFilter,
      setNamedFilter: (id: string | undefined) => chosen.push(id),
    } as unknown as ListUrlStateApi;
    const { result } = renderHook(() =>
      useNamedFilterQueue({
        screen: definition,
        urlState,
        userRoles: undefined,
        translate,
        filterPayload: [],
        rangeFilters: [],
        activeNamedFilter: namedFilter ?? definition.defaultNamedFilter,
        listPayloadFor: () => ({}),
      }),
    );
    return { empty: result.current.namedFilterEmpty, chosen };
  }

  test("offers no reset while only the screen default is active", () => {
    const { empty } = emptyStateFor(undefined);
    expect(empty?.title).toBe("empty.title");
    expect(empty?.onReset).toBeUndefined();
  });

  test("a filter named by the URL can be reset", () => {
    const { empty, chosen } = emptyStateFor("open");
    empty?.onReset?.();
    expect(chosen).toStrictEqual([undefined]);
  });
});

describe("summary row", () => {
  const narrowing = {
    namedFilter: "open",
    search: "acme",
    filter: { status: "open" },
    filters: [{ field: "status", op: "eq", value: "open" }],
  };
  const paging = {
    sort: "number",
    sortDirection: "desc",
    offset: 50,
    cursor: "abc",
    limit: 25,
    totalCount: true,
  };

  test("asks with the narrowing the user sees, without sort, paging and the total flag", () => {
    expect(summaryRowPayload({ ...narrowing, ...paging }, undefined)).toStrictEqual(narrowing);
  });

  test("a static param is added but never overrides a list key", () => {
    const payload = summaryRowPayload(narrowing, { currency: "EUR", search: "other" });
    expect(payload).toEqual({ ...narrowing, currency: "EUR" });
  });

  test.each([
    ["a number", { label: "Orders", value: 8 }, true],
    ["a string with a known tone", { label: "Late", value: "3", tone: "bad" }, true],
    ["a missing label", { value: 3 }, true],
    ["a non-string label", { label: 5, value: 1 }, false],
    ["an object value", { label: "A", value: { nested: true } }, false],
    ["an unknown tone", { label: "B", value: 1, tone: "purple" }, false],
  ])("an answered item with %s: %p is kept: %p", (_what, item, isKept) => {
    const good = { label: "C", value: 2 };
    expect<unknown>(parseSummaryItems({ items: [item, good] })).toEqual(
      isKept ? [item, good] : [good],
    );
  });

  test.each([[null], [{ items: "x" }], [[{ label: "A", value: 1 }]]])(
    "%p is no answer with an items array and gives nothing",
    (answer) => {
      expect(parseSummaryItems(answer)).toEqual([]);
    },
  );
});
