// Rows of an entityList that change after the first load: a sub-list opening under a row, and
// live entries that wait behind the "Show new" button.

import { describe, expect, test } from "bun:test";
import { Fragment, type ReactNode, useState } from "react";
import type { DataTableProps } from "../../primitives.tsx";
import { type LiveEvent, LiveEventsProvider } from "../../sse/live-events.tsx";
import { act, fireEvent, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { useArrange } from "../arrange-context.tsx";
import {
  failedWrite,
  listScreen,
  press,
  type ScreenSetup,
  settle,
  showScreen,
  textField,
} from "./_screen-stage.tsx";

// "hold" keeps the sub-list element from the tap, the way a native row's detail page does.
function HoldingTable(props: DataTableProps): ReactNode {
  const [held, setHeld] = useState<() => ReactNode>(() => () => null);
  return (
    <>
      {held()}
      {props.rows.map((row) => (
        <Fragment key={row.id}>
          <button
            type="button"
            data-testid={`row-${row.id}`}
            onClick={() => setHeld(() => () => props.renderExpandedRow?.(row))}
          />
          {props.rowActions?.map((action) => (
            <button
              key={action.id}
              type="button"
              data-testid={`action-${row.id}-${action.id}`}
              onClick={() => void action.onTrigger(row)}
            />
          ))}
        </Fragment>
      ))}
    </>
  );
}

function ArrangeableTable({ rows }: DataTableProps): ReactNode {
  const arrangeable = useArrange() !== undefined;
  return <p data-testid="arrangeable">{rows.length > 0 && (arrangeable ? "yes" : "no")}</p>;
}

function OpenedTable(props: DataTableProps): ReactNode {
  if (props.renderExpandedRow === undefined) return <ArrangeableTable {...props} />;
  return props.rows.map((row) => (
    <Fragment key={row.id}>{props.renderExpandedRow?.(row)}</Fragment>
  ));
}

function FilterableTable(props: DataTableProps): ReactNode {
  return (
    <>
      <ArrangeableTable {...props} />
      <button
        type="button"
        data-testid="clear-status"
        onClick={() => props.onFilterChange?.("status", [])}
      />
    </>
  );
}

// What the arrange step of the mounted list resolved with.
let storedSteps: boolean[] = [];

/** The outer list with every sub-list open and one arrange step of its own. */
function ArrangingTable(props: DataTableProps): ReactNode {
  const arrange = useArrange();
  if (props.renderExpandedRow === undefined) return null;
  return (
    <>
      <button
        type="button"
        data-testid="arrange-step"
        onClick={() =>
          void arrange
            ?.move({
              id: "post-1",
              label: "Post",
              from: { parentId: "rent-1", beforeId: null },
              to: { parentId: "rent-1", beforeId: "post-0" },
            })
            .then((stored) => storedSteps.push(stored))
        }
      />
      {props.rows.map((row) => (
        <Fragment key={row.id}>{props.renderExpandedRow?.(row)}</Fragment>
      ))}
    </>
  );
}

function HeldSearch(): ReactNode {
  const [typed, setTyped] = useState("");
  return (
    <button type="button" data-testid="sub-search" onClick={() => setTyped("rent")}>
      {typed}
    </button>
  );
}

function SearchableTable(props: DataTableProps): ReactNode {
  if (props.renderExpandedRow !== undefined) {
    return props.rows.map((row) => (
      <div key={row.id} data-testid={`row-${row.id}`}>
        {props.rowActions?.map((action) => (
          <button
            key={action.id}
            type="button"
            data-testid={`action-${row.id}-${action.id}`}
            onClick={() => void action.onTrigger(row)}
          />
        ))}
        {props.renderExpandedRow?.(row)}
      </div>
    ));
  }
  return <HeldSearch />;
}

describe("entityList expandableRow", () => {
  const RENTS = "app:query:rent:list";
  const POSTS = "app:query:post:list";
  const MARK_POSTED = "action-post-of-rent-1-mark-posted";
  const parentOf = (payload: unknown): unknown => Object(payload).filter?.value;

  const writeAction = (id: string) =>
    ({ kind: "writeHandler", id, label: id, handler: `app:write:post:${id}` }) as const;

  async function open(setup: ScreenSetup = {}, expandable = true) {
    const view = showScreen(
      listScreen({
        rowActions: [writeAction("add-post")],
        ...(expandable && {
          expandableRow: {
            kind: "relatedList",
            title: "Posts",
            query: POSTS,
            parentFilter: { field: "rent" },
            columns: [{ field: "date", label: "Date" }],
            actions: [writeAction("plan")],
            rowActions: [writeAction("mark-posted")],
          },
        }),
      }),
      {
        ...setup,
        answers: {
          [RENTS]: [{ id: "rent-1" }, { id: "rent-2" }],
          [POSTS]: (payload) => [{ id: `post-of-${parentOf(payload)}`, date: "2026-10-01" }],
        },
      },
    );
    await screen.findByTestId("row-rent-1");
    const loads = (query: string) => view.queries.filter(({ type }) => type === query);
    return {
      posts: () => loads(POSTS),
      counts: () => ({ rents: loads(RENTS).length, posts: loads(POSTS).length }),
    };
  }

  test.each([
    ["every row is loaded", 3, "yes"],
    ["the list has more rows than one page", 2, "no"],
  ])("rows can be arranged while %s", async (_name, pageSize, expected) => {
    const arrange = { handler: "app:write:post:arrange" };
    const expandableRow = {
      kind: "relatedList",
      title: "",
      query: POSTS,
      columns: [],
      arrange,
    } as const;
    showScreen(listScreen({ pageSize, expandableRow }), {
      primitives: { DataTable: ArrangeableTable },
      answers: { [RENTS]: [{ id: "rent-1" }, { id: "rent-2" }] },
    });
    await waitFor(() => expect(screen.getByTestId("arrangeable").textContent).toBe(expected));
  });

  test("a default filter keeps the rows fixed until it is cleared", async () => {
    const arrange = { handler: "app:write:post:arrange" };
    const expandableRow = {
      kind: "relatedList",
      title: "",
      query: POSTS,
      columns: [],
      arrange,
    } as const;
    showScreen(listScreen({ expandableRow, defaultFilters: { status: ["open"] } }), {
      primitives: { DataTable: FilterableTable },
      entity: {
        fields: {
          name: textField,
          status: { type: "select", options: ["open"], filterable: true, required: false },
        },
      },
      answers: { [RENTS]: [{ id: "rent-1" }] },
    });
    await waitFor(() => expect(screen.getByTestId("arrangeable").textContent).toBe("no"));
    await press("clear-status");
    await waitFor(() => expect(screen.getByTestId("arrangeable").textContent).toBe("yes"));
  });

  test("a sub-list keeps its search when an action of the outer row reloads it", async () => {
    const { counts } = await open({ primitives: { DataTable: SearchableTable } });
    const [subSearch] = await screen.findAllByTestId("sub-search");
    if (subSearch !== undefined) fireEvent.click(subSearch);
    await waitFor(() => expect(counts().posts).toBeGreaterThan(0));
    await settle();
    const before = counts().posts;
    await press("action-rent-1-add-post");
    await waitFor(() => expect(counts().posts).toBeGreaterThan(before));
    expect(screen.getAllByTestId("sub-search")[0]?.textContent).toBe("rent");
  });

  test.each([
    ["all of them are loaded", null, "yes"],
    ["more wait on the server", "next", "no"],
  ])("sub-rows can be arranged while %s", async (_name, nextCursor, expected) => {
    const expandableRow = {
      kind: "relatedList",
      title: "",
      query: POSTS,
      columns: [{ field: "date", label: "Date" }],
      arrange: { handler: "app:write:post:arrange" },
    } as const;
    showScreen(listScreen({ expandableRow }), {
      primitives: { DataTable: OpenedTable },
      answers: {
        [RENTS]: [{ id: "rent-1" }],
        [POSTS]: { rows: [{ id: "post-1", date: "2026-10-01" }], nextCursor },
      },
    });
    await waitFor(() => expect(screen.getByTestId("arrangeable").textContent).toBe(expected));
  });

  test.each([
    ["their own query", POSTS, false],
    ["the query of the outer list", RENTS, false],
    ["a query whose reload fails", POSTS, true],
  ])(
    "an arrange step resolves once the sub-lists on %s answered, one request each",
    async (_name, query, reloadFails) => {
      storedSteps = [];
      const held: (() => void)[] = [];
      let holding = false;
      const rows = (payload: unknown) => {
        const parent = parentOf(payload);
        if (parent === undefined) return [{ id: "rent-1" }, { id: "rent-2" }];
        const answer = [{ id: `post-of-${parent}`, date: "2026-10-01" }];
        if (!holding) return answer;
        return new Promise((resolve) => {
          held.push(() => resolve(reloadFails ? failedWrite : answer));
        });
      };
      const view = showScreen(
        listScreen({
          expandableRow: {
            kind: "relatedList",
            title: "Posts",
            query,
            parentFilter: { field: "rent" },
            columns: [{ field: "date", label: "Date" }],
            arrange: { handler: "app:write:post:arrange" },
          },
        }),
        {
          primitives: { DataTable: ArrangingTable },
          answers: { [RENTS]: rows, [POSTS]: rows },
        },
      );
      const subLoads = () =>
        view.queries
          .filter(({ payload }) => parentOf(payload) !== undefined)
          .map(({ payload }) => parentOf(payload));
      await waitFor(() => expect(subLoads()).toHaveLength(2));
      await settle();
      holding = true;
      await press("arrange-step");
      await settle();
      expect(subLoads().slice(2).sort()).toEqual(["rent-1", "rent-2"]);
      expect(storedSteps).toEqual([]);
      await act(async () => {
        for (const release of held) release();
      });
      await waitFor(() => expect(storedSteps).toEqual([true]));
      expect(subLoads()).toHaveLength(4);
    },
  );

  test("a screen without expandableRow offers no toggle", async () => {
    await open({}, false);
    expect(screen.queryByTestId("toggle-rent-1")).toBeNull();
  });

  test("a closed row loads nothing; opening it loads the sub-list of that row", async () => {
    const { posts } = await open();
    expect(posts()).toEqual([]);
    await press("toggle-rent-1");
    await screen.findByTestId(MARK_POSTED);
    expect(posts().map(({ payload }) => parentOf(payload))).toEqual(["rent-1"]);
    expect(screen.getByTestId("toggle-rent-1").getAttribute("aria-expanded")).toBe("true");
  });

  test("several rows stay open and closing one leaves the other", async () => {
    await open();
    const isOpen = (id: string) => screen.queryByTestId(`expansion-${id}`) !== null;
    await press("toggle-rent-1");
    await press("toggle-rent-2");
    expect([isOpen("rent-1"), isOpen("rent-2")]).toEqual([true, true]);
    await press("toggle-rent-1");
    expect([isOpen("rent-1"), isOpen("rent-2")]).toEqual([false, true]);
  });

  test.each([
    ["a title action", "render-edit-action-plan"],
    ["an action of its outer row", "action-rent-1-add-post"],
  ])("a sub-list held since the tap refetches after %s", async (_case, actionTestId) => {
    const { counts } = await open({ primitives: { DataTable: HoldingTable } });
    await press("row-rent-1");
    await screen.findByTestId(MARK_POSTED);
    const before = counts().posts;
    await press(actionTestId);
    await waitFor(() => expect(counts().posts).toBe(before + 1));
  });

  test.each<[string, ScreenSetup["server"], number]>([
    ["a successful sub-list write reloads both lists once", undefined, 1],
    ["a failed one reloads neither", { write: () => failedWrite }, 0],
  ])("%s", async (_name, server, reloads) => {
    const { counts } = await open({ ...(server && { server }) });
    await press("toggle-rent-1");
    await screen.findByTestId(MARK_POSTED);
    const before = counts();
    await press(MARK_POSTED);
    await settle();
    expect(counts()).toEqual({ rents: before.rents + reloads, posts: before.posts + reloads });
  });
});

describe("entityList new-data button", () => {
  type Rent = { readonly id: string; readonly version: number; readonly name: string };
  const rent = (id: string, version = 1): Rent => ({ id, version, name: "x" });
  const BUTTON = "render-list-new-data";
  const newDataButton = () => {
    const button = screen.queryByTestId(BUTTON);
    return button && [button.textContent, button.dataset["collapsed"]];
  };
  /** Every row with its note; a muted row shows as `~`. */
  const rows = () =>
    screen.queryAllByTestId(/^row-/).map((row) => {
      const isMuted = row.querySelector("[data-muted=true]") !== null;
      return `${isMuted ? "~" : ""}${row.textContent}${row.dataset["note"] ?? ""}`;
    });

  async function open(...initial: Rent[]) {
    let stored = initial;
    let fullLoads = 0;
    let emit: (event: LiveEvent) => void = () => {};
    showScreen(listScreen(), {
      answers: {
        // An id filter fetches changed rows, `fields` asks which rows exist, the rest loads all.
        "app:query:rent:list": (payload) => {
          const [filter] = Array.isArray(payload["filters"]) ? payload["filters"] : [];
          if (filter?.field === "id") return stored.filter(({ id }) => filter.value.includes(id));
          if ("fields" in payload) return stored.map(({ id }) => ({ id }));
          fullLoads += 1;
          return { rows: stored, nextCursor: null, total: stored.length };
        },
      },
      frame: (view) => (
        <LiveEventsProvider
          value={(_entity, listener) => {
            emit = listener;
            return () => {};
          }}
        >
          {view}
        </LiveEventsProvider>
      ),
    });
    await screen.findByTestId("row-rent-1");
    expect(newDataButton()).toBeNull();
    /** What the server holds from now on, and the live events that tell so. */
    const change = (next: Rent[], ...events: [id: string, eventType: string][]) => {
      stored = next;
      const createdAt = "2026-01-01T00:00:00.000Z";
      act(() => {
        for (const [id, eventType] of events) {
          emit({ type: "rent", data: { id, aggregateType: "rent", eventType, createdAt } });
        }
      });
    };
    return { change, fullLoads: () => fullLoads };
  }
  const buttonBecomes = (texts: [string, string] | null) =>
    waitFor(() => expect(newDataButton()).toEqual(texts));

  test("a new entry waits behind the button, leaves the rows alone and loads on click", async () => {
    const { change, fullLoads } = await open(rent("rent-1"));
    const loads = fullLoads();
    change([rent("new"), rent("rent-1")], ["new", "created"]);
    await buttonBecomes(["Show 1 new entry", "1 new"]);
    expect(rows()).toEqual(["rent-1"]);
    expect(fullLoads()).toBe(loads);
    fireEvent.click(screen.getByTestId(BUTTON));
    await waitFor(() => expect(rows()).toEqual(["new", "rent-1"]));
    expect(newDataButton()).toBeNull();
    expect(fullLoads()).toBe(loads + 1);
  });

  test("a deleted row stays grey with a note until the click", async () => {
    const { change } = await open(rent("rent-1"), rent("rent-2"));
    expect(rows()).toEqual(["rent-1", "rent-2"]);
    change([rent("rent-1")], ["rent-2", "deleted"]);
    await buttonBecomes(["1 entry gone, refresh", "1 gone"]);
    expect(rows()).toEqual(["rent-1", "~rent-2gone"]);
    fireEvent.click(screen.getByTestId(BUTTON));
    await waitFor(() => expect(rows()).toEqual(["rent-1"]));
    expect(newDataButton()).toBeNull();
  });

  test("a deleted row that comes back is no longer grey and the button leaves", async () => {
    const { change } = await open(rent("rent-1"), rent("rent-2"));
    change([rent("rent-1")], ["rent-2", "deleted"]);
    await waitFor(() => expect(rows()).toEqual(["rent-1", "~rent-2gone"]));
    change([rent("rent-1"), rent("rent-2", 2)], ["rent-2", "updated"]);
    await buttonBecomes(null);
    expect(rows()).toEqual(["rent-1", "rent-2"]);
  });

  test("new and gone entries share one button", async () => {
    const { change } = await open(rent("rent-1"), rent("rent-2"));
    change([rent("new"), rent("rent-1")], ["new", "created"], ["rent-2", "deleted"]);
    await buttonBecomes(["Show 1 new, 1 gone", "1 new, 1 gone"]);
    expect(rows()).toEqual(["rent-1", "~rent-2gone"]);
  });

  test("several new entries are counted", async () => {
    const { change } = await open(rent("rent-1"));
    change([rent("n1"), rent("n2"), rent("rent-1")], ["n1", "created"], ["n2", "created"]);
    await buttonBecomes(["Show 2 new entries", "2 new"]);
  });
});
