// InfinityList: pages, empty and error state, overtaken requests, position of the selected row.
import { describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor } from "../../__tests__/test-utils.tsx";
import type { InfinityListSelection } from "../infinity-list.tsx";
import {
  failure,
  inbox,
  page,
  pending,
  renderWithDispatcher,
  row,
  serve,
  shows,
  stubIntersectionsBeforeEach,
} from "./_widget-stage.tsx";

const sentinel = stubIntersectionsBeforeEach();

describe("InfinityList", () => {
  test("endContent follows the rows inside the scroll area, not the empty state", async () => {
    const { dispatcher } = serve(page([row("m1", "Hallo")]), page([]));
    const view = (query: string) =>
      inbox({ query, emptyState: <p>Leer</p>, endContent: <p>Nicht gefunden?</p> });
    const { rerender } = renderWithDispatcher(view("inbox:query:message:list"), dispatcher);
    await shows("Hallo");
    const hint = screen.getByText("Nicht gefunden?");
    expect(screen.getByTestId("inbox").lastElementChild).toBe(hint);
    rerender(view("inbox:query:message:search"));
    await shows("Leer");
    expect(screen.queryByText("Nicht gefunden?")).toBeNull();
  });

  test("renders the first page", async () => {
    renderWithDispatcher(inbox(), serve(page([row("m1", "Hallo")])).dispatcher);
    expect(await screen.findAllByText("Hallo")).toHaveLength(1);
  });

  test("loads the next page as soon as the sentinel becomes visible", async () => {
    const { dispatcher, payloads } = serve(
      page([row("m1", "Erste")], "c1"),
      page([row("m2", "Zweite")]),
    );
    renderWithDispatcher(inbox(), dispatcher);
    await shows("Erste");
    await sentinel.fireOnceObserved();
    await shows("Zweite");
    screen.getByText("Erste");
    expect(payloads.length).toBe(2);
  });

  test("a row that reappears on page 2 is not rendered twice", async () => {
    // Page 2 re-serves m2, as an offset cursor does after a live merge shifted the offset.
    const { dispatcher } = serve(
      page([row("m1", "Erste"), row("m2", "Zweite")], "c1"),
      page([row("m2", "Zweite"), row("m3", "Dritte")]),
    );
    renderWithDispatcher(inbox(), dispatcher);
    await shows("Zweite");
    await sentinel.fireOnceObserved();
    await shows("Dritte");
    expect(screen.getAllByText("Zweite")).toHaveLength(1);
  });

  test("a failed query shows the error state, retry reloads", async () => {
    const { dispatcher, payloads } = serve(failure, page([row("m1", "Hallo")]));
    renderWithDispatcher(inbox(), dispatcher);
    fireEvent.click(await screen.findByRole("button"));
    await shows("Hallo");
    expect(payloads.length).toBe(2);
  });

  test("an empty result renders the empty state", async () => {
    const list = inbox({ emptyState: <span>Keine Nachrichten</span> });
    renderWithDispatcher(list, serve(page([])).dispatcher);
    expect(await screen.findAllByText("Keine Nachrichten")).toHaveLength(1);
  });

  // Without request sequencing, a slow first response (keystroke 1 in a search field)
  // lands after a faster second one and the rows no longer match the payload.
  test("discards an outdated response when an earlier request resolves later", async () => {
    const { dispatcher, resolvers } = pending();
    const { rerender } = renderWithDispatcher(inbox({ payload: { search: "Bo" } }), dispatcher);
    await waitFor(() => expect(resolvers.length).toBe(1));
    rerender(inbox({ payload: { search: "Bob" } }));
    await waitFor(() => expect(resolvers.length).toBe(2));

    resolvers[1]?.(page([row("m2", "Bob-Treffer")]));
    await shows("Bob-Treffer");

    resolvers[0]?.(page([row("m1", "Bo-Treffer")]));
    await waitFor(() => {
      expect(screen.queryByText("Bo-Treffer")).toBeNull();
      screen.getByText("Bob-Treffer");
    });
  });
});

describe("InfinityList selection position", () => {
  function renderSelection(selectedId: string | null) {
    const { dispatcher } = serve(page([row("m1", "Eins"), row("m2", "Zwei"), row("m3", "Drei")]));
    const seen: InfinityListSelection[] = [];
    const view = (id: string | null) =>
      inbox({
        testId: undefined,
        selectedId: id,
        onSelectionChange: (selection) => seen.push(selection),
      });
    const { rerender } = renderWithDispatcher(view(selectedId), dispatcher);
    return { seen, select: (id: string) => rerender(view(id)) };
  }

  test("reports index, total and both neighbours for a middle row", async () => {
    const { seen } = renderSelection("m2");
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(seen.at(-1)).toEqual({
      index: 1,
      total: 3,
      prevId: "m1",
      nextId: "m3",
      hasMore: false,
    });
  });

  test("has no previous neighbour on the first row and follows a changed selection", async () => {
    const { seen, select } = renderSelection("m1");
    await waitFor(() => expect(seen.at(-1)?.index).toBe(0));
    expect(seen.at(-1)?.prevId).toBeNull();
    select("m3");
    await waitFor(() => expect(seen.at(-1)?.index).toBe(2));
    expect(seen.at(-1)?.nextId).toBeNull();
  });

  test("stays silent without a selection or for a row that is not loaded", async () => {
    const { seen, select } = renderSelection(null);
    await shows("Drei");
    select("missing");
    expect(seen).toEqual([]);
  });
});
