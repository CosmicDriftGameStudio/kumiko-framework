// An entity list patches changed rows by id. Entries a reload would add or drop wait behind the
// notice, and no row moves before the click.

import { describe, expect, test } from "bun:test";
import {
  LIVE_REFETCH_COALESCE_MS,
  LIVE_REFETCH_MAX_GAP_MS,
} from "../../hooks/live-refetch-scheduler.ts";
import { LIVE_RESYNC_EVENT_TYPE } from "../../index.ts";
import {
  advance,
  asksIds,
  BASE_PAYLOAD,
  FOREIGN_ENTITY,
  fakeClock,
  openList,
  type Row,
  row,
  rowsOf,
  type Signal,
  settle,
} from "./_list-rows-stage.tsx";

fakeClock();

const foreignEvent = { id: "x", entity: FOREIGN_ENTITY };

/** An infinite list in pages of two rows, with the second page loaded. */
async function openTwoPages(initial = rowsOf("a", "b", "c", "d"), payload = {}) {
  const list = await openList(initial, { infinite: true, pageSize: 2, payload });
  await list.loadMore();
  return list;
}

describe("changed rows", () => {
  test("a changed visible row shows its new values in place with exactly one id query", async () => {
    const list = await openList(rowsOf("a", "b", "c"), { payload: { sort: "id" } });
    expect(list.shown()).toEqual(["a", "b", "c"]);
    const before = list.view().rows;

    await list.change([row("a"), row("b", 2, "b changed"), row("c")], { id: "b" });

    expect(list.shown()).toEqual(["a", "b changed", "c"]);
    expect(list.view().rows[0]).toBe(before[0]);
    expect(list.view().waiting.count).toBe(0);
    expect(list.server.calls).toHaveLength(2);
    expect(list.server.calls[1]).toEqual({
      limit: 1,
      filters: [{ field: "id", op: "in", value: ["b"] }],
    });
  });

  test("changes to 300 entries that are not shown cost one probe and leave the view alone", async () => {
    const list = await openList(rowsOf("a", "b"));
    const before = list.view().rows;
    const hidden = Array.from({ length: 300 }, (_, index) => ({ id: `hidden-${index}` }));

    await list.change(before, ...hidden);

    expect(list.view().rows).toBe(before);
    expect(list.view().waiting.count).toBe(0);
    expect(list.server.calls).toHaveLength(2);
    expect(list.server.calls[1]?.["fields"]).toEqual(["id"]);
  });

  test("a row of the second page is patched without page queries", async () => {
    const list = await openTwoPages(undefined, { sort: "id" });
    expect(list.shown()).toEqual(["a", "b", "c", "d"]);
    const callsBefore = list.server.calls.length;

    await list.change([row("a"), row("b"), row("c", 2, "c2"), row("d")], { id: "c" });

    expect(list.shown()).toEqual(["a", "b", "c2", "d"]);
    expect(list.server.calls).toHaveLength(callsBefore + 1);
    expect(list.server.calls.at(-1)?.["cursor"]).toBeUndefined();
    expect(list.view().waiting.count).toBe(0);
  });

  test("an event of another entity or without id compares and swaps the changed row", async () => {
    const list = await openList(rowsOf("a"));
    await list.change([row("a", 2, "a2")], {});
    expect(list.shown()).toEqual(["a2"]);
    await list.change([row("a", 3, "a3")], foreignEvent);
    expect(list.shown()).toEqual(["a3"]);
  });

  test("a resync after a hidden tab or lost connection compares once and moves no row", async () => {
    const list = await openList(rowsOf("a"));

    await list.change([row("n"), row("a", 2, "a2")], { eventType: LIVE_RESYNC_EVENT_TYPE });

    expect(list.shown()).toEqual(["a2"]);
    expect(list.view().waiting.added).toBe(1);
    expect(list.server.calls).toHaveLength(2);
    expect(list.server.calls[1]).toEqual(BASE_PAYLOAD);
  });

  test.each([
    ["a failed id query", { fails: asksIds }],
    ["a handler that ignores the id filter", { ignoresIdFilter: true }],
  ])("%s falls back to a full reload without a notice", async (_what, behaviour) => {
    const list = await openList(rowsOf("a", "b"));
    Object.assign(list.server, behaviour);

    await list.change([row("a"), row("b", 2, "b2")], { id: "b" });

    expect(list.shown()).toEqual(["a", "b2"]);
    expect(list.view().waiting.count).toBe(0);
    expect(list.server.calls.at(-1)).toEqual(BASE_PAYLOAD);
  });

  test("an older replacement loses against a newer loaded row", async () => {
    const list = await openList([row("a", 3, "a3")]);
    await list.change([row("a", 2, "a2")], { id: "a" });
    expect(list.shown()).toEqual(["a3"]);
  });

  test("an answer that arrives after a payload change is dropped", async () => {
    const list = await openList(rowsOf("a", "b"));
    const release = list.holdAnswers(asksIds);
    await list.change([row("a"), row("b", 2, "b2")], { id: "b" });
    list.server.rows = rowsOf("z");
    await list.switchTo({ limit: 19 });
    await release();

    expect(list.shown()).toEqual(["z"]);
    expect(list.view().waiting.count).toBe(0);
  });

  test("a swapped value does not jump back while the next page is loading", async () => {
    const list = await openList(rowsOf("a", "b", "c", "d"), { payload: { limit: 2 } });
    await list.change([row("a"), row("b", 2, "b2"), row("c"), row("d")], { id: "b" });
    expect(list.shown()).toEqual(["a", "b2"]);

    const release = list.holdAnswers(({ offset }) => offset === 2);
    await list.switchTo({ limit: 2, offset: 2 });
    expect(list.shown()).not.toContain("b");

    await release();
    expect(list.shown()).toEqual(["c", "d"]);
  });
});

describe("what waits behind the notice", () => {
  const created = (id: string) => ({ id, eventType: "created" });
  const deleted = (id: string) => ({ id, eventType: "deleted" });
  const nothing = { added: 0, removed: 0, count: 0, removedIds: [] };
  const oneAdded = { ...nothing, added: 1, count: 1 };
  const bGone = { ...nothing, removed: 1, count: 1, removedIds: ["b"] };

  type NoticeCase = {
    what: string;
    next: Row[];
    signals: Signal[];
    shown: string[];
    waiting: { added: number; removed: number; count: number; removedIds: string[] };
  };
  // The page holds two rows; `next` is what the server has when the signals arrive.
  test.each<NoticeCase>([
    {
      what: "a deleted row stays until the click",
      next: rowsOf("a"),
      signals: [deleted("b")],
      shown: ["a", "b"],
      waiting: bGone,
    },
    {
      what: "new and gone entries are counted apart",
      next: rowsOf("a", "n"),
      signals: [created("n"), deleted("b")],
      shown: ["a", "b"],
      waiting: { added: 1, removed: 1, count: 2, removedIds: ["b"] },
    },
    {
      what: "a changed sort field that pushes the row off the page counts as gone, not as new",
      next: [row("a"), row("c"), row("b", 2, "zz")],
      signals: [{ id: "b" }],
      shown: ["a", "zz"],
      waiting: bGone,
    },
    {
      what: "a changed sort field that only reorders the same page gives no notice",
      next: [row("b", 2, "0"), row("a")],
      signals: [{ id: "b" }],
      shown: ["a", "0"],
      waiting: nothing,
    },
    {
      what: "a row a new entry pushes to the next page is neither grey nor gone",
      next: rowsOf("a", "n", "b"),
      signals: [created("n")],
      shown: ["a", "b"],
      waiting: oneAdded,
    },
    {
      what: "a row that only moved up counts as one change",
      next: rowsOf("a", "x", "b"),
      signals: [{ id: "unrelated" }],
      shown: ["a", "b"],
      waiting: { ...nothing, count: 1 },
    },
  ])("$what", async ({ next, signals, shown, waiting }) => {
    const list = await openList(rowsOf("a", "b"), { payload: { limit: 2 } });
    await list.change(next, ...signals);

    expect(list.shown()).toEqual(shown);
    const { added, removed, count, removedIds } = list.view().waiting;
    expect({ added, removed, count, removedIds: [...removedIds] }).toEqual(waiting);
  });

  test("a new entry behind the full page raises the total silently", async () => {
    const list = await openList(rowsOf("a", "b"), { payload: { limit: 2 } });
    expect(list.view().page?.total).toBe(2);

    await list.change(rowsOf("a", "b", "c"), created("c"));

    expect(list.shown()).toEqual(["a", "b"]);
    expect(list.view().page?.total).toBe(3);
    expect(list.view().waiting.count).toBe(0);
  });

  test("the count follows entries that come and are taken back", async () => {
    const list = await openList(rowsOf("a", "b"));
    await list.change(rowsOf("a", "b", "c"), created("c"));
    expect(list.view().waiting.count).toBe(1);
    await list.change(rowsOf("a", "b", "c", "d"), created("d"));
    expect(list.view().waiting.count).toBe(2);
    await list.change(rowsOf("a", "b", "c"), deleted("d"));
    expect(list.view().waiting.count).toBe(1);

    await list.change(rowsOf("a", "b"), deleted("c"));
    // The fourth run of a stream waits out the scheduler's growing gap.
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();
    expect(list.view().waiting.count).toBe(0);
  });

  test("a deleted row that returns takes its notice back", async () => {
    const list = await openList(rowsOf("a", "b"));
    await list.change(rowsOf("a"), deleted("b"));
    expect(list.view().waiting.count).toBe(1);

    await list.change([row("a"), row("b", 2, "b2")], { id: "b" });
    expect(list.view().waiting.count).toBe(0);
    expect(list.view().waiting.removedIds.size).toBe(0);
  });

  test("an event during the running id query is not lost to a stale read of the notice", async () => {
    const list = await openList(rowsOf("a", "b"));
    const release = list.holdAnswers(asksIds);
    list.server.rows = rowsOf("a");
    list.emit(deleted("b"));
    await advance(LIVE_REFETCH_COALESCE_MS);
    list.emit({ id: "a" });
    await release();
    await settle();

    expect(list.view().waiting.count).toBe(1);
  });

  test.each([
    ["behind the last loaded row", ["a", "b", "c", "d", "e"], "e"],
    ["in the middle of page 2", ["a", "b", "bb", "c", "d"], "bb"],
  ])("infinite: a new entry %s waits, also after page 1 is mixed again", async (_, next, id) => {
    const list = await openTwoPages();

    await list.change(rowsOf(...next), created(id));
    expect(list.shown()).toEqual(["a", "b", "c", "d"]);
    expect(list.view().waiting.count).toBeGreaterThan(0);

    await list.change(list.server.rows, foreignEvent);
    expect(list.shown()).toEqual(["a", "b", "c", "d"]);
    expect(list.view().waiting.count).toBeGreaterThan(0);
  });

  test.each<Omit<NoticeCase, "waiting">>([
    {
      what: "a change on page 2 survives a foreign event in the same batch",
      next: [row("a"), row("b"), row("c", 2, "c2")],
      signals: [{ id: "c" }, deleted("d"), foreignEvent],
      shown: ["a", "b", "c2", "d"],
    },
    {
      what: "a foreign event keeps the standing notice and moves no row",
      next: rowsOf("n", "a", "b", "c", "d"),
      signals: [created("n")],
      shown: ["a", "b", "c", "d"],
    },
  ])("infinite: $what, then nothing more is asked", async ({ next, signals, shown }) => {
    const list = await openTwoPages(undefined, { sort: "id" });
    await list.change(next, ...signals);
    list.emit(foreignEvent);
    await settle();
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();

    expect(list.shown()).toEqual(shown);
    expect(list.view().waiting.count).toBe(1);
    const settledCalls = list.server.calls.length;
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    await settle();
    expect(list.server.calls).toHaveLength(settledCalls);
  });

  test("infinite: an automatic comparison of two pages sends exactly one query", async () => {
    const list = await openTwoPages();
    const callsBefore = list.server.calls.length;
    await list.change(list.server.rows, foreignEvent);
    expect(list.server.calls).toHaveLength(callsBefore + 1);
  });

  test("infinite: an event during a page request is judged after the answer", async () => {
    const list = await openList(rowsOf("a", "b", "c", "d"), {
      infinite: true,
      pageSize: 2,
      payload: { sort: "id" },
    });
    const release = list.holdAnswers();
    await list.loadMore();
    await list.change([row("a"), row("b"), row("c", 2, "c2"), row("d")], { id: "c" });
    expect(list.view().waiting.count).toBe(0);

    // The held page still carries the old row "c".
    await release();
    await settle();
    expect(list.shown()).toEqual(["a", "b", "c2", "d"]);
    expect(list.view().waiting.count).toBe(0);
  });

  test("infinite: a sort change beyond the probe cap is no false alarm", async () => {
    const many = Array.from({ length: 300 }, (_, index) => row(`r${100 + index}`));
    const list = await openList(many, { infinite: true, pageSize: 150 });
    await list.loadMore();
    expect(list.view().rows).toHaveLength(300);

    const moved = many.map((shown) => (shown["id"] === "r350" ? row("r350", 2, "zzz") : shown));
    await list.change(moved, { id: "r350" });

    expect(list.shown()).toContain("zzz");
    expect(list.view().waiting.count).toBe(0);
  });
});

describe("the click on the notice", () => {
  test("loads a new entry that moved no row before and only asked for ids", async () => {
    const list = await openList(rowsOf("a", "b"));
    const before = list.view().rows;

    await list.change(rowsOf("n", "a", "b"), { id: "n" });
    expect(list.view().waiting).toMatchObject({ added: 1, removed: 0, count: 1 });
    expect(list.view().rows).toBe(before);
    expect(list.view().page?.total).toBe(2);
    expect(list.server.calls[1]).toEqual({ ...BASE_PAYLOAD, fields: ["id"] });

    await list.showNewData();
    expect(list.shown()).toEqual(["n", "a", "b"]);
    expect(list.view().waiting.count).toBe(0);
    expect(list.view().page?.total).toBe(3);
  });

  test("drops a deleted row", async () => {
    const list = await openList(rowsOf("a", "b"));
    await list.change(rowsOf("a"), { id: "b" });
    await list.showNewData();
    expect(list.shown()).toEqual(["a"]);
    expect(list.view().waiting.count).toBe(0);
  });

  test.each([false, true])(
    "clears the notice when the reload returns the identical page (infinite: %p)",
    async (infinite) => {
      const list = await openList(rowsOf("a", "b"), { infinite });
      const before = list.view().rows;
      await list.change(rowsOf("n", "a", "b"), { id: "n" });
      expect(list.view().waiting.count).toBe(1);

      list.server.rows = rowsOf("a", "b");
      await list.showNewData();

      expect(list.view().waiting.count).toBe(0);
      expect(list.view().rows).toBe(before);
    },
  );

  test("infinite: an event while all pages reload is judged after that answer", async () => {
    const list = await openTwoPages();
    const release = list.holdAnswers();
    await list.showNewData();
    await list.change(rowsOf("e", "a", "b", "c", "d"), { id: "e", eventType: "created" });
    expect(list.view().waiting.count).toBe(0);

    await release();
    await settle();
    expect(list.view().waiting.count).toBe(1);
  });

  test("infinite: a second click while all pages reload sends no further request", async () => {
    const list = await openTwoPages();
    const release = list.holdAnswers();
    await list.showNewData();
    await settle();
    const callsAfterFirstClick = list.server.calls.length;

    await list.showNewData();
    await settle();
    expect(list.server.calls).toHaveLength(callsAfterFirstClick);
    await release();
  });

  test("infinite: a click while the next page loads reloads every page after its answer", async () => {
    const list = await openTwoPages(rowsOf("a", "b", "d", "e", "f", "g"));
    await list.change(rowsOf("a", "b", "c", "d", "e", "f", "g"), { id: "c" });
    expect(list.view().waiting.count).toBe(1);

    const release = list.holdAnswers();
    await list.loadMore();
    await list.showNewData();
    await release();
    await settle();

    expect(list.shown()).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(list.view().waiting.count).toBe(0);
  });
});

test("an empty list shows the first entry by itself", async () => {
  const list = await openList([]);
  expect(list.shown()).toStrictEqual([]);
  await list.change(rowsOf("first"), { id: "first" });
  expect(list.shown()).toEqual(["first"]);
  expect(list.view().waiting.count).toBe(0);
});

test("an own write refreshes at once and its live signals raise no notice", async () => {
  const list = await openList(rowsOf("a", "b"));
  list.server.rows = [row("a"), row("b", 2, "b edited"), row("n")];
  await list.refreshAfterWrite();
  expect(list.shown()).toEqual(["a", "b edited", "n"]);

  await list.change(list.server.rows, { id: "b" }, { id: "n" });
  expect(list.view().waiting.count).toBe(0);
  expect(list.shown()).toEqual(["a", "b edited", "n"]);
});

test("infinite: the notice is gone after switching the filter away and back", async () => {
  const list = await openList(rowsOf("a", "b"), { infinite: true, pageSize: 5 });
  await list.change(rowsOf("a", "b", "c"), { id: "c" });
  expect(list.view().waiting.count).toBe(1);

  await list.switchTo({ limit: 19 });
  await list.switchTo({});
  expect(list.shown()).toEqual(["a", "b", "c"]);
  expect(list.view().waiting.count).toBe(0);
});
