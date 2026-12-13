import { describe, expect, test } from "bun:test";
import { isListStateAtDefault, listResetUpdates } from "../list-reset.ts";
import { parseStoredListStateJson, sanitizeStoredListState } from "../list-state-schema.ts";

describe("list reset", () => {
  test("only the page param counts as default", () => {
    expect(isListStateAtDefault({ "orders.page": "3" }, "orders")).toBe(true);
    expect(isListStateAtDefault({ "orders.q": "acme" }, "orders")).toBe(false);
    expect(isListStateAtDefault({ "orders.f.status": "~" }, "orders")).toBe(false);
  });

  test("the exact screen prefix is matched, a longer screen id is left alone", () => {
    const params = { "orders.q": "a", "orders-archive.q": "b", other: "c" };
    expect(listResetUpdates(params, "orders")).toEqual({ "orders.q": null });
  });

  test("the no-filter marker is cleared like any other list key", () => {
    expect(listResetUpdates({ "orders.f.status": "~" }, "orders")).toEqual({
      "orders.f.status": null,
    });
  });
});

describe("stored list state", () => {
  const known = { columnFields: ["name", "city"], filterFields: ["status", "created"] };

  test("malformed storage reads as nothing remembered", () => {
    expect(parseStoredListStateJson("{not json")).toBeUndefined();
    expect(parseStoredListStateJson(JSON.stringify({ params: { q: 1 } }))).toBeUndefined();
    expect(parseStoredListStateJson(JSON.stringify({ view: { density: "huge" } }))).toBeUndefined();
  });

  test("a filter's display label is kept with its value, a label of an unknown field drops", () => {
    const sanitized = sanitizeStoredListState(
      { params: { "f.status": "t1", "fl.status": "Growth team", "fl.gone": "x" } },
      known,
    );
    expect(sanitized?.params).toEqual({ "f.status": "t1", "fl.status": "Growth team" });
  });

  test("the named filter param survives, unknown suffixes still drop", () => {
    const sanitized = sanitizeStoredListState(
      { params: { filter: "overdue", q: "x", unknown: "1" } },
      known,
    );
    expect(sanitized?.params).toEqual({ filter: "overdue", q: "x" });
  });

  test("keys and columns the screen no longer has are dropped", () => {
    const sanitized = sanitizeStoredListState(
      {
        params: {
          q: "x",
          sort: "name",
          "f.status": "open",
          "f.gone": "1",
          "f.created.from": "d",
          junk: "1",
        },
        view: {
          columns: [
            { field: "name", visible: true },
            { field: "removed", visible: false },
          ],
          density: "compact",
        },
      },
      known,
    );
    expect(sanitized?.params).toEqual({
      q: "x",
      sort: "name",
      "f.status": "open",
      "f.created.from": "d",
    });
    expect(sanitized?.view?.columns).toEqual([{ field: "name", visible: true }]);
    expect(sanitized?.view?.density).toBe("compact");
  });

  test("a remembered group field survives only while it is a column; off is kept", () => {
    expect(sanitizeStoredListState({ view: { groupBy: "city" } }, known)?.view?.groupBy).toBe(
      "city",
    );
    expect(sanitizeStoredListState({ view: { groupBy: "" } }, known)?.view?.groupBy).toBe("");
    expect(
      sanitizeStoredListState({ view: { groupBy: "gone" } }, known)?.view?.groupBy,
    ).toBeUndefined();
  });

  test("number range bounds hang off a known facet field", () => {
    const sanitized = sanitizeStoredListState(
      { params: { "f.amount.min": "10", "f.amount.max": "20", "f.other.min": "1" } },
      { columnFields: [], filterFields: ["amount"] },
    );
    expect(sanitized?.params).toEqual({ "f.amount.min": "10", "f.amount.max": "20" });
  });
});
