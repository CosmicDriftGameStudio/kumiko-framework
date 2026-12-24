// Reloads the list asks for itself: after a plain live event, after a write, after a failed page.

import { describe, expect, test } from "bun:test";
import { OWN_WRITE_WINDOW_MS } from "../../context/own-writes.ts";
import { NOTHING_WAITING } from "../../hooks/row-comparison.ts";
import type { ListAggregates } from "../../hooks/use-list-aggregates.ts";
import { LIVE_RESYNC_EVENT_TYPE } from "../../index.ts";
import {
  advance,
  asksLaterPage,
  ENTITY,
  fakeClock,
  openList,
  row,
  rowsOf,
  settle,
  ungrouped,
} from "./_list-rows-stage.tsx";

fakeClock();

const resync = { eventType: LIVE_RESYNC_EVENT_TYPE };

describe("infinite list that reloads on live events", () => {
  async function openPages(...ids: string[]) {
    const list = await openList(rowsOf(...ids), { live: "reload", infinite: true, pageSize: 2 });
    expect(list.shown()).toEqual(["a", "b"]);
    return list;
  }

  test("a live event after a load-more updates a row of the first page", async () => {
    const list = await openPages("a", "b", "c");
    await list.loadMore();
    await list.change([row("a", 2, "a done"), row("b"), row("c")], resync);

    expect(list.shown()).toEqual(["a done", "b", "c"]);
    expect(list.view().infinite?.hasMore).toBe(false);
    expect(list.server.calls.at(-1)?.["cursor"]).toBeUndefined();
  });

  test("a row deleted from the first page disappears while later pages stay", async () => {
    const list = await openPages("a", "b", "c", "d");
    await list.loadMore();
    await list.change(rowsOf("b", "c", "d"), resync);
    expect(list.shown()).toEqual(["b", "c", "d"]);
  });

  test("a write keeps the loaded pages and refreshes rows beyond the first page", async () => {
    const list = await openPages("a", "b", "c");
    await list.loadMore();
    list.server.rows = [row("a"), row("b"), row("c", 2, "c done")];
    await list.refreshAfterWrite();
    expect(list.shown()).toEqual(["a", "b", "c done"]);
    expect(list.view().infinite?.hasMore).toBe(false);
  });

  test("a failed load-more surfaces the error and retry clears it", async () => {
    const list = await openPages("a", "b", "c");
    list.server.fails = asksLaterPage;
    await list.loadMore();
    expect(list.view().error).toMatchObject({ code: "network" });
    expect(list.shown()).toEqual(["a", "b"]);

    await list.retry();
    expect(list.view().error).toBeNull();
  });

  test("the click on a new list is not swallowed by the reload still running for the old one", async () => {
    const list = await openPages("a", "b", "c");
    await list.loadMore();
    const release = list.holdAnswers();
    const oldReload = await list.beginRefresh();

    await list.switchTo({ search: "new" });
    const callsBefore = list.server.calls.length;
    await list.showNewData();
    const askedByClick = list.server.calls.slice(callsBefore);
    expect(askedByClick[0]).toMatchObject({ search: "new" });
    await release();
    await oldReload;
  });
});

describe("a finished write", () => {
  const isSearch = (payload: object) => Object(payload).search === "ann";

  const written = [row("a", 2, "a written"), row("b"), row("c")];

  test("that outlives a payload change refetches the key shown at completion", async () => {
    const list = await openList(rowsOf("a"), { live: "reload", payload: { search: "" } });
    // The click handler of the first render, as a row action holds it while its write runs.
    const refreshAtClick = list.view().refreshAfterWrite;
    // Debounced search lands while the write is still running; its fetch reads pre-write state.
    await list.switchTo({ search: "ann" });
    expect(list.server.calls.filter(isSearch)).toHaveLength(1);
    expect(list.shown()).toEqual(["a"]);

    list.server.rows = written;
    await list.refreshAfterWrite(refreshAtClick);
    expect(list.shown()).toEqual(["a written", "b", "c"]);
    expect(list.server.calls.filter(isSearch)).toHaveLength(2);
  });

  test("whose reload of two pages outlives a payload change does the same", async () => {
    const list = await openList(rowsOf("a", "b", "c"), {
      live: "reload",
      infinite: true,
      pageSize: 2,
      payload: { search: "" },
    });
    await list.loadMore();
    expect(list.shown()).toEqual(["a", "b", "c"]);
    const release = list.holdAnswers((payload) => !isSearch(payload));
    const reload = await list.beginRefresh();
    await list.switchTo({ search: "ann" });
    expect(list.server.calls.filter(isSearch)).toHaveLength(1);

    list.server.rows = written;
    await release();
    await reload();
    await advance(0);
    expect(list.shown()).toEqual(["a written", "b"]);
    expect(list.server.calls.filter(isSearch)).toHaveLength(2);
  });

  test("also reloads another mounted query of the same type, such as a panel", async () => {
    const list = await openList(rowsOf("a"), { live: "reload", panelPayload: { limit: 1 } });
    expect(list.panelRows()).toHaveLength(1);
    list.server.rows = [];
    await list.refreshAfterWrite();
    expect(list.panelRows()).toEqual([]);
    expect(list.shown()).toStrictEqual([]);
  });
});

describe("what this session wrote itself", () => {
  // Only ids in uuid form are remembered from a write.
  const uuid = (last: string) => `01a0244b-71f2-76e4-854f-${last.padStart(12, "0")}`;
  const [A, B, NEW, THEIRS] = [uuid("a"), uuid("b"), uuid("c"), uuid("d")];
  const created = { id: NEW, answer: { id: NEW } };

  test("a created entry appears without a click, and the notice never shows", async () => {
    const list = await openList(rowsOf(A, B));
    await list.write({ title: "Outage", answer: { id: NEW } });
    await list.change(rowsOf(NEW, A, B), { id: NEW });
    expect(list.shown()).toEqual([NEW, A, B]);
    expect(Math.max(...list.seenCounts)).toBe(0);
  });

  test("the signal may arrive before the write is answered", async () => {
    const list = await openList(rowsOf(A, B));
    await list.change(rowsOf(NEW, A, B), { id: NEW });
    expect(list.shown()).toEqual([A, B]);
    await list.write({ answer: { id: NEW } });
    await settle();
    expect(list.shown()).toEqual([NEW, A, B]);
    expect(list.view().waiting.count).toBe(0);
  });

  test("an entry the own write removes goes at once, whatever key names it", async () => {
    const list = await openList(rowsOf(A, B));
    await list.write({ incidentId: A, answer: {} });
    await list.change(rowsOf(B), { id: A });
    expect(list.shown()).toEqual([B]);
  });

  test("someone else's entry waits, also right after an own write", async () => {
    const list = await openList(rowsOf(A, B));
    await list.write({ answer: { id: NEW } });
    await list.change(rowsOf(THEIRS, A, B), { id: THEIRS });
    expect(list.shown()).toEqual([A, B]);
    expect(list.view().waiting).toMatchObject({ added: 1, count: 1 });
  });

  test("an own entry shows at once and brings along what already waited", async () => {
    const list = await openList(rowsOf(A, B));
    await list.change(rowsOf(THEIRS, A, B), { id: THEIRS });
    expect(list.view().waiting.count).toBe(1);
    await list.write({ answer: { id: NEW } });
    await list.change(rowsOf(NEW, THEIRS, A, B), { id: NEW });
    expect(list.shown()).toEqual([NEW, THEIRS, A, B]);
  });

  test("after the window a change to the same record counts as someone else's", async () => {
    const list = await openList(rowsOf(A, B));
    await list.write({ id: A, answer: {} });
    await advance(OWN_WRITE_WINDOW_MS);
    await list.change(rowsOf(B), { id: A });
    expect(list.shown()).toEqual([A, B]);
    expect(list.view().waiting.removed).toBe(1);
  });

  // A new group is only counted, so the write's entity decides whose it is.
  test.each([
    ["the same entity reloads the groups", "f:write:invoice:open", 1, 0],
    ["something else leaves the count waiting", "f:write:note-entry:create", 0, 1],
  ])("an own write to %s", async (_what, writeType, reloads, waitingAfter) => {
    let shown = 0;
    const waiting = { ...NOTHING_WAITING, added: 1, count: 1 };
    const show = async () => void shown++;
    const grouped: ListAggregates = {
      ...ungrouped,
      grouped: true,
      calm: { waiting, error: null, show },
    };
    const list = await openList([], { aggregates: grouped });
    expect(shown).toBe(0);
    expect(list.view().waiting.count).toBe(1);

    await list.write(created, writeType);
    expect(shown).toBe(reloads);
    expect(list.view().waiting.count).toBe(waitingAfter);
  });

  test("only ids and the entity are remembered, never what was typed", async () => {
    const list = await openList(rowsOf(A, B));
    await list.write({ id: A, title: "Outage", password: "secret", answer: {} });
    expect(list.remembered()).toEqual(new Set([ENTITY, A]));
  });
});
