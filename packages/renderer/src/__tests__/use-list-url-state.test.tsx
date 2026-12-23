//
// useListUrlState defines the URL-state contract per screen-ID namespace:
// `?<screenId>.sort=…&<screenId>.dir=…&<screenId>.q=…&<screenId>.page=…`.
// Multiple lists on the route can share the URL without parameter conflicts.
// Page resets when sorting or filters change; sorting is preserved when searching.

import { describe, expect, mock, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { type NavApi, NavProvider } from "../app/nav.tsx";
import { useListUrlState } from "../hooks/use-list-url-state.ts";

type Params = Record<string, string>;
type Updates = Record<string, string | null>;
type ListState = ReturnType<typeof useListUrlState>;

function mountList(initial: Params = {}, defaults?: Parameters<typeof useListUrlState>[1]) {
  let params: Params = { ...initial };
  const captures: Updates[] = [];
  const nav: NavApi = {
    route: undefined,
    navigate: mock(),
    replace: mock(),
    hrefFor: () => "",
    get searchParams() {
      return params;
    },
    // A fresh object per update, like a real router, so memos keyed on the params see the change.
    setSearchParams: (updates) => {
      captures.push(updates);
      const next = { ...params };
      for (const [key, value] of Object.entries(updates)) {
        if (value === null) delete next[key];
        else next[key] = value;
      }
      params = next;
    },
  };
  const hook = renderHook(() => useListUrlState("orders", defaults), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <NavProvider value={nav}>{children}</NavProvider>
    ),
  });
  return { ...hook, captures };
}

const sortedByName = { "orders.sort": "name", "orders.dir": "asc", "orders.page": "3" };
const dateRange = {
  "orders.f.createdAt.from": "2020-06-10",
  "orders.f.createdAt.to": "2020-06-14",
};
const allCleared = { "orders.page": null, "orders.filter": null };

describe("useListUrlState", () => {
  test("Default state: no URL parameter → sort=null, q='', page=1", () => {
    const { result } = mountList();
    expect(result.current.sort).toBeNull();
    expect(result.current.q).toBe("");
    expect(result.current.page).toBe(1);
  });

  test("reads sort+dir from URL parameters (with screenId prefix)", () => {
    const { result } = mountList({ "orders.sort": "createdAt", "orders.dir": "desc" });
    expect(result.current.sort).toEqual({ field: "createdAt", dir: "desc" });
  });

  test.each<[string, Params]>([
    [
      "sort of ANOTHER list (namespacing)",
      { "incidents.sort": "severity", "incidents.dir": "asc" },
    ],
    ["invalid dir 'foo' (defensive parse)", { "orders.sort": "name", "orders.dir": "foo" }],
  ])("%s → sort=null", (_name, params) => {
    expect(mountList(params).result.current.sort).toBeNull();
  });

  test("invalid page (negative, NaN, 0) → falls back to 1", () => {
    expect(mountList({ "orders.page": "-3" }).result.current.page).toBe(1);
  });

  test("reads faceted filters from .f.<field>-Keys (comma-split), namespaced", () => {
    const { result } = mountList({
      "orders.f.status": "draft,published",
      "orders.f.active": "true",
      "incidents.f.status": "open", // other list → ignored
    });
    expect(result.current.filters).toEqual({ status: ["draft", "published"], active: ["true"] });
  });

  // The date-range facet shares the .f. namespace so clearFilters covers it; both bounds have
  // to land in ONE params update, or the second call overwrites the first.
  test.each<[string, Params, (list: ListState) => void, Updates]>([
    [
      "setSort writes sort+dir, resets page",
      { "orders.page": "5" },
      (list) => list.setSort({ field: "name", dir: "asc" }),
      { "orders.sort": "name", "orders.dir": "asc", "orders.page": null },
    ],
    [
      "setSort(null) deletes sort+dir+page",
      sortedByName,
      (list) => list.setSort(null),
      { "orders.sort": null, "orders.dir": null, "orders.page": null },
    ],
    [
      "setQ writes q + resets page (sort remains untouched)",
      sortedByName,
      (list) => list.setQ("acme"),
      { "orders.q": "acme", "orders.page": null },
    ],
    [
      "setQ('') deletes the q key",
      { "orders.q": "acme" },
      (list) => list.setQ(""),
      { "orders.q": null, "orders.page": null },
    ],
    [
      "setPage(1) deletes the key (default page = unprefixed URL)",
      { "orders.page": "5" },
      (list) => list.setPage(1),
      { "orders.page": null },
    ],
    [
      "setPage(N>1) stores the page as a string",
      {},
      (list) => list.setPage(7),
      { "orders.page": "7" },
    ],
    [
      "setFilter writes comma-joined values + resets page",
      { "orders.page": "4" },
      (list) => list.setFilter("status", ["draft", "review"]),
      { "orders.f.status": "draft,review", "orders.page": null },
    ],
    [
      "setFilter with an empty array deletes the facet key",
      { "orders.f.status": "draft" },
      (list) => list.setFilter("status", []),
      { "orders.f.status": null, "orders.page": null },
    ],
    [
      "setDateRange writes both boundaries atomically + resets page",
      { "orders.page": "4" },
      (list) => list.setDateRange("createdAt", { from: "2020-06-10", to: "2020-06-14" }),
      { ...dateRange, "orders.page": null },
    ],
    [
      "setDateRange with an empty boundary deletes only that key",
      dateRange,
      (list) => list.setDateRange("createdAt", { from: "", to: "2020-06-14" }),
      { ...dateRange, "orders.f.createdAt.from": null, "orders.page": null },
    ],
    [
      "clearFilters also deletes the date range boundaries",
      dateRange,
      (list) => list.clearFilters(),
      { ...allCleared, "orders.f.createdAt.from": null, "orders.f.createdAt.to": null },
    ],
    [
      "clearFilters deletes all active .f.<field>-keys",
      { "orders.f.status": "draft", "orders.f.active": "true" },
      (list) => list.clearFilters(),
      { ...allCleared, "orders.f.status": null, "orders.f.active": null },
    ],
  ])("%s", (_name, initial, change, written) => {
    const { result, captures } = mountList(initial);
    act(() => change(result.current));
    expect(captures).toHaveLength(1);
    expect(captures[0]).toStrictEqual(written);
  });

  test("clearFilters returns a field with a default to that default", () => {
    const { result, rerender } = mountList({}, { status: ["open"] });
    // The stub nav does not re-render on its own, so each URL change is followed by a rerender.
    act(() => result.current.setFilter("status", ["closed"]));
    rerender();
    expect(result.current.filters).toEqual({ status: ["closed"] });
    act(() => result.current.clearFilters());
    rerender();
    expect(result.current.filters).toEqual({ status: ["open"] });
  });

  test("showAllFilters switches a default off and clears the others", () => {
    const { result, rerender, captures } = mountList(
      { "orders.f.kind": "a" },
      { status: ["open"] },
    );
    act(() => result.current.showAllFilters());
    expect(captures[0]).toEqual({ ...allCleared, "orders.f.status": "~", "orders.f.kind": null });
    rerender();
    expect(result.current.filters).toEqual({ status: [] });
  });
});
