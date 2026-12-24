// Lists that cannot patch by id (a search term, a projection, a signal without ids) compare a quiet
// answer with the shown rows. Rows the signal already carries, and renamed linked records, are
// settled with as few requests as possible.

import { describe, expect, test } from "bun:test";
import { LIVE_REFETCH_MAX_GAP_MS } from "../../hooks/live-refetch-scheduler.ts";
import { LIVE_RESYNC_EVENT_TYPE, SEARCH_INDEXED_EVENT_TYPE } from "../../index.ts";
import {
  advance,
  BASE_PAYLOAD,
  fakeClock,
  idsOfInFilter,
  openList,
  type Row,
  row,
  rowsOf,
  type Signal,
} from "./_list-rows-stage.tsx";

fakeClock();

const searched = { payload: { search: "inv" } };

describe("compare with a quiet answer", () => {
  const noId: Signal = {};
  const withId: Signal = { id: "a" };
  const resync: Signal = { eventType: LIVE_RESYNC_EVENT_TYPE };
  const searchIndexed: Signal = { eventType: SEARCH_INDEXED_EVENT_TYPE };

  // The list shows "a" and "b"; "a2" is a changed "a", "n" and "c" are new entries.
  test.each([
    ["a searched list", searched, withId, ["n", "a2", "b"]],
    ["a searched list on a resync", searched, resync, ["n", "a2", "b"]],
    ["a searched list once the index holds the write", searched, searchIndexed, ["a2", "b", "c"]],
    ["a signal without an id (restricted role)", {}, noId, ["a2", "b", "c"]],
    ["a projection list", { live: "compare" as const }, withId, ["a2", "b", "c"]],
  ])("%s swaps a changed row in place and holds a new entry back", async (...testCase) => {
    const [, options, signal, next] = testCase;
    const list = await openList(rowsOf("a", "b"), options);
    expect(list.view().liveNotices).toBe(true);

    const rows = next.map((name) => (name === "a2" ? row("a", 2, "a2") : row(name)));
    await list.change(rows, signal);
    expect(list.shown()).toEqual(["a2", "b"]);
    expect(list.view().waiting).toMatchObject({ added: 1, removed: 0, count: 1 });
    expect(list.server.calls.at(-1)).toEqual({ ...BASE_PAYLOAD, ...Object(options).payload });

    await list.showNewData();
    expect(list.shown()).toEqual(next);
    expect(list.view().waiting.count).toBe(0);
  });

  test("a row that no longer matches the search stays shown and pale until the click", async () => {
    const list = await openList(rowsOf("a", "b"), searched);
    await list.change(rowsOf("b"), { id: "a" });
    expect(list.shown()).toEqual(["a", "b"]);
    expect(list.view().waiting.removed).toBe(1);
    expect([...list.view().waiting.removedIds]).toEqual(["a"]);
  });

  test("only a changed order moves no row and raises no notice", async () => {
    const list = await openList(rowsOf("a", "b"), searched);
    const before = list.view().rows;
    await list.change(rowsOf("b", "a"), noId);
    expect(list.view().rows).toBe(before);
    expect(list.view().waiting.count).toBe(0);
  });

  test("rows without a usable id keep the plain reload", async () => {
    const list = await openList([{ name: "a" }, { name: "b" }], searched);
    await list.change([{ name: "a" }, { name: "b2" }], noId);
    expect(list.shown()).toEqual(["a", "b2"]);
    expect(list.view().waiting.count).toBe(0);
  });

  test("a failed comparison keeps the shown rows and the next signal tries again", async () => {
    const list = await openList(rowsOf("a", "b"), searched);
    const before = list.view().rows;
    list.server.fails = () => true;
    await list.change(before, noId);
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    const callsAfterFailure = list.server.calls.length;
    expect(list.view().rows).toBe(before);
    expect(list.view().waiting.count).toBe(0);
    expect(list.view().error).toMatchObject({ code: "network" });

    list.server.fails = () => false;
    await list.change([row("a", 2, "a2"), row("b")], noId);
    expect(list.server.calls.length).toBeGreaterThan(callsAfterFailure);
    expect(list.shown()).toEqual(["a2", "b"]);
    expect(list.view().error).toBeNull();
  });

  test("infinite: asks for as many rows as are loaded, plus one", async () => {
    const list = await openList(rowsOf("a", "b", "c"), { ...searched, infinite: true });
    await list.change([row("a"), row("b", 2, "b2"), row("c"), row("d")], noId);
    expect(list.server.calls.at(-1)).toMatchObject({ limit: 4 });
    expect(list.shown()).toEqual(["a", "b2", "c"]);
    expect(list.view().waiting.added).toBe(1);
  });
});

describe("rows pushed with the signal", () => {
  const byId = { sort: "id" };
  const pushed: Signal = { id: "b", version: 2, row: row("b", 2, "b pushed") };
  const bundled: Signal = { ids: ["b"] };
  const unnamed: Signal = { id: "b", version: 2, row: { id: "b", version: 2 } };
  const fields = ["name", "version"];

  test.each([
    ["a column neither filtered nor sorted", byId, pushed],
    ["every requested column is there", { ...byId, fields }, pushed],
    ["a payload key set to undefined", { ...byId, search: undefined }, pushed],
  ])("are shown without a request: %s", async (_what, payload, signal) => {
    const list = await openList(rowsOf("a", "b"), { payload });
    const before = list.view().rows;
    await list.change([row("a"), row("b", 3, "b fetched")], signal);

    expect(list.shown()).toEqual(["a", "b pushed"]);
    expect(list.view().rows[0]).toBe(before[0]);
    expect(list.view().waiting.count).toBe(0);
    expect(list.server.calls).toHaveLength(1);
  });

  // Last: the ids each further request asks for; undefined asks for the whole range.
  test.each<[string, Row, Signal[], (string[] | undefined)[]]>([
    ["the sorted column changed", { sort: "name" }, [pushed], [["b"], undefined]],
    ["a requested column is missing", { ...byId, fields }, [unnamed], [["b"]]],
    ["the client cannot judge a search", { ...byId, search: "b" }, [pushed], [undefined]],
    ["the signal carries no row", byId, [{ id: "b", version: 2 }], [["b"]]],
    ["a bundled frame names only ids", byId, [bundled], [["b"]]],
    ["a bundled frame follows and makes the pushed row old", byId, [pushed, bundled], [["b"]]],
  ])("are asked from the server: %s", async (_what, payload, signals, askedIds) => {
    const list = await openList(rowsOf("a", "b"), { payload });
    await list.change([row("a"), row("b", 3, "b fetched")], ...signals);

    expect(list.server.calls.slice(1).map(idsOfInFilter)).toEqual(askedIds);
    expect(list.shown()).toEqual(["a", "b fetched"]);
  });

  test("a changed filtered column asks with the list's own filter and counts the row as gone", async () => {
    const byName = { field: "name", op: "eq", value: "x" };
    const list = await openList([row("a", 1, "x"), row("b", 1, "x")], {
      payload: { ...byId, filters: [byName] },
    });
    await list.change([row("a", 1, "x")], { id: "b", version: 2, row: row("b", 2, "y") });

    expect(list.server.calls).toHaveLength(2);
    expect(list.server.calls[1]).toEqual({
      limit: 1,
      filters: [byName, { field: "id", op: "in", value: ["b"] }],
    });
    expect(list.view().waiting).toMatchObject({ removed: 1, count: 1 });
  });

  test("a pushed row older than the shown one never replaces it", async () => {
    const list = await openList([row("a"), row("b", 3, "b newest")], { payload: byId });
    await list.change(list.server.rows, pushed);
    expect(list.shown()).toEqual(["a", "b newest"]);
    expect(list.server.calls).toHaveLength(1);
  });
});

// A list row carries the names of linked records in `_refs`. Renaming such a record changes the
// row's content, not its version.
describe("names of linked records", () => {
  const invoice = (id: string, customerId: string, customer: string, version = 1): Row =>
    row(id, version, id, { customerId, _refs: { customerId: customer } });
  const beta = invoice("b", "c2", "Beta");
  const openInvoices = (...rows: Row[]) =>
    openList(rows, { referenceLinks: [{ field: "customerId", entity: "customer" }] });
  const customersIn = (list: Awaited<ReturnType<typeof openList>>) =>
    list.view().rows.map((shown) => Object(shown["_refs"]).customerId);

  test("other content of the same version replaces the row; an older version never wins", async () => {
    const list = await openInvoices(invoice("a", "c1", "Acme"), beta);
    await list.change([invoice("a", "c1", "Acme AG"), beta], { id: "a" });
    expect(customersIn(list)).toEqual(["Acme AG", "Beta"]);

    await list.change([invoice("a", "c1", "Stale name", 0), beta], { id: "a" });
    expect(customersIn(list)).toEqual(["Acme AG", "Beta"]);
    expect(list.view().waiting.count).toBe(0);
  });

  test("renaming a linked record asks exactly the rows that show it and moves nothing", async () => {
    const list = await openInvoices(invoice("a", "c1", "Acme"), beta, invoice("c", "c1", "Acme"));
    const renamed = [invoice("a", "c1", "Acme AG"), beta, invoice("c", "c1", "Acme AG")];
    await list.change(renamed, { entity: "customer", id: "c1" });

    expect(idsOfInFilter(list.server.calls.at(-1))).toEqual(["a", "c"]);
    expect(customersIn(list)).toEqual(["Acme AG", "Beta", "Acme AG"]);
    expect(list.view().waiting.count).toBe(0);
  });

  test("a row that links several records is found by any of them", async () => {
    const rows = [
      row("a", 1, "a", { customerIds: ["c1", "c2"] }),
      row("b", 1, "b", { customerIds: ["c3"] }),
    ];
    const list = await openList(rows, {
      referenceLinks: [{ field: "customerIds", entity: "customer" }],
    });
    await list.change(rows, { entity: "customer", id: "c2" });
    expect(list.server.calls).toHaveLength(2);
    expect(idsOfInFilter(list.server.calls[1])).toEqual(["a"]);
  });

  test("a signal without ids compares the shown range", async () => {
    const list = await openInvoices(invoice("a", "c1", "Acme"), beta);
    await list.change([invoice("a", "c1", "Acme AG"), beta], { entity: "customer" });
    expect(list.server.calls).toHaveLength(2);
    expect(idsOfInFilter(list.server.calls[1])).toBeUndefined();
    expect(customersIn(list)).toEqual(["Acme AG", "Beta"]);
  });

  test("a linked record no shown row refers to causes no request", async () => {
    const list = await openInvoices(invoice("a", "c1", "Acme"), beta);
    const before = list.view().rows;
    await list.change([invoice("a", "c1", "Acme AG"), beta], { entity: "customer", id: "c9" });
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    expect(list.server.calls).toHaveLength(1);
    expect(list.view().rows).toBe(before);
  });
});
