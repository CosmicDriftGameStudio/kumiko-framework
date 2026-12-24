// A calm grouped list: live signals compare quietly. Rows of open groups swap in place, a closed
// group shows its new count at once, everything else waits behind the notice. Groups never change
// their open state by themselves.

import { describe, expect, test } from "bun:test";
import { type ReactNode, useEffect } from "react";
import { ListGroupPageBridges } from "../../components/list-group-page-bridges.tsx";
import type { QueryResult } from "../../headless/index.ts";
import { useListAggregates } from "../../hooks/use-list-aggregates.ts";
import { DispatcherProvider, LiveEventsProvider } from "../../index.ts";
import {
  act,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import { createLiveFeed } from "./_list-rows-stage.tsx";

type Ticket = { id: string; version: number; status: string; title: string };
const ticket = (id: string, status: string, title = id, version = 1): Ticket => ({
  id,
  version,
  status,
  title,
});

function AggregatesProbe({ groupField }: { readonly groupField: string | undefined }): ReactNode {
  const { totals, serverGroups, groupPages, rows, calm } = useListAggregates({
    queryType: "crm:query:ticket:list",
    payload: {},
    table: groupField ? undefined : { totals: [{ field: "version", kind: "sum" }] },
    groupField,
    pageSize: 50,
    paging: "cursor",
    translate: (key: string) => key,
    calm: true,
  });
  const groups = serverGroups?.groups ?? [];
  const onHeaderVisible = serverGroups?.onHeaderVisible;
  const keys = groups.map((group) => group.key).join(",");
  useEffect(() => {
    for (const key of keys.split(",").filter(Boolean)) onHeaderVisible?.(key);
  }, [keys, onHeaderVisible]);
  return (
    <>
      <ListGroupPageBridges {...groupPages} />
      {groups.map(({ key, count, collapsed }) => (
        <button
          key={key}
          type="button"
          data-testid={`group-${key}`}
          onClick={() => serverGroups?.onToggle(key)}
        >
          {`${count}|${collapsed ? "closed" : "open"}`}
        </button>
      ))}
      <span data-testid="total">{String(totals?.measures[0]?.value)}</span>
      <span data-testid="rows">{rows.map((shown) => String(shown["title"])).join(",")}</span>
      <button type="button" data-testid="waiting" onClick={() => void calm?.show()}>
        {calm?.waiting.count}
      </button>
    </>
  );
}

type AggregatePayload = {
  readonly aggregate?: { readonly groupBy?: string };
  readonly filters?: readonly { readonly field: string; readonly value: string }[];
};

const click = (id: string) => fireEvent.click(screen.getByTestId(id));
const reads = (id: string, text: string) =>
  waitFor(() => expect(screen.getByTestId(id).textContent).toBe(text));
const text = (id: string) => screen.getByTestId(id).textContent;

function openTickets(tickets: Ticket[], { grouped = true } = {}) {
  const server = { tickets, calls: 0, gate: undefined as Promise<void> | undefined };
  const feed = createLiveFeed();
  const answer = async (_type: string, payload: unknown): Promise<QueryResult<unknown>> => {
    server.calls += 1;
    const { aggregate, filters }: AggregatePayload = Object(payload);
    if (aggregate === undefined) {
      const status = filters?.find(({ field }) => field === "status")?.value;
      const rows = server.tickets.filter((shown) => shown.status === status);
      return { isSuccess: true, data: { rows, nextCursor: null } };
    }
    if (aggregate.groupBy === undefined) {
      const sum = server.tickets.reduce((total, { version }) => total + version, 0);
      const all = { key: null, count: server.tickets.length, measures: [sum] };
      return { isSuccess: true, data: { groups: [all] } };
    }
    const byStatus = Map.groupBy(server.tickets, ({ status }) => status);
    const groups = [...byStatus].map(([key, { length }]) => ({ key, count: length, measures: [] }));
    // Read first, answered later: what changes in between is not in this answer.
    await server.gate;
    return { isSuccess: true, data: { groups } };
  };
  const dispatcher = createMockDispatcher({
    query: answer,
    queryBatch: (queries) => Promise.all(queries.map(({ type, payload }) => answer(type, payload))),
  });
  render(
    <LiveEventsProvider value={feed.subscribe}>
      <DispatcherProvider dispatcher={dispatcher}>
        <AggregatesProbe groupField={grouped ? "status" : undefined} />
      </DispatcherProvider>
    </LiveEventsProvider>,
  );
  return {
    server,
    /** The server now holds `next`, a signal arrives and the list has asked again. */
    async change(next: Ticket[]) {
      server.tickets = next;
      const before = server.calls;
      act(() => feed.emit({ entity: "ticket" }));
      await waitFor(() => expect(server.calls).toBeGreaterThan(before));
      await act(async () => {});
    },
  };
}

describe("calm grouped list live", () => {
  const t1 = ticket("t1", "open");
  const t2 = ticket("t2", "open");

  test("a changed row of an open group swaps in place and nothing waits", async () => {
    const { change } = openTickets([t1, t2]);
    await reads("rows", "t1,t2");
    await change([ticket("t1", "open", "uno", 2), t2]);
    await reads("rows", "uno,t2");
    expect(text("waiting")).toBe("0");
    expect(text("group-open")).toBe("2|open");
  });

  test("a closed group shows its new count at once", async () => {
    const { change } = openTickets([t1, ticket("t2", "done")]);
    await reads("group-done", "1|open");
    click("group-done");
    await reads("group-done", "1|closed");
    await change([t1, ticket("t2", "done"), ticket("t3", "done")]);
    await reads("group-done", "2|closed");
    expect(text("waiting")).toBe("0");
  });

  test.each([
    ["an entry of an open group", [t1], [t1, t2], "t1", "1|open", "t1,t2", "2|open"],
    ["a row that left an open group", [t1, t2], [t2], "t1,t2", "2|open", "t2", "1|open"],
  ])("%s waits; rows and count follow the click", async (...testCase) => {
    const [, initial, next, rowsBefore, groupBefore, rowsAfter, groupAfter] = testCase;
    const { change } = openTickets(initial);
    await reads("rows", rowsBefore);
    await change(next);
    await reads("waiting", "1");
    expect(text("group-open")).toBe(groupBefore);
    expect(text("rows")).toBe(rowsBefore);

    click("waiting");
    await reads("rows", rowsAfter);
    expect(text("group-open")).toBe(groupAfter);
    expect(text("waiting")).toBe("0");
  });

  test("a completely new group waits behind the notice and the groups keep their state", async () => {
    const { change } = openTickets([t1]);
    await reads("group-open", "1|open");
    await change([t1, ticket("t5", "new")]);
    await reads("waiting", "1");
    expect(screen.queryByTestId("group-new")).toBeNull();
    expect(text("group-open")).toBe("1|open");

    click("waiting");
    await reads("group-new", "1|open");
    expect(text("group-open")).toBe("1|open");
  });

  test("the click drops the notice even when the reloaded answer equals the old one", async () => {
    const { change, server } = openTickets([t1]);
    await reads("rows", "t1");
    await change([t1, t2]);
    await reads("waiting", "1");

    server.tickets = [t1];
    click("waiting");
    await reads("waiting", "0");
    expect(text("rows")).toBe("t1");
    expect(text("group-open")).toBe("1|open");
  });

  test("a change that lands while the click reloads raises the notice again", async () => {
    const { change, server } = openTickets([t1]);
    await reads("rows", "t1");
    const withNewGroup = [t1, ticket("t2", "new")];
    await change(withNewGroup);
    await reads("waiting", "1");

    const { promise, resolve } = Promise.withResolvers<void>();
    server.gate = promise;
    const asked = server.calls;
    click("waiting");
    await waitFor(() => expect(server.calls).toBeGreaterThan(asked));
    await change([...withNewGroup, ticket("t3", "late")]);
    server.gate = undefined;
    await act(async () => resolve());

    await reads("group-new", "1|open");
    await reads("waiting", "1");
    expect(screen.queryByTestId("group-late")).toBeNull();
  });
});

test("an ungrouped list keeps its totals live", async () => {
  const { change } = openTickets([ticket("t1", "open")], { grouped: false });
  await reads("total", "1");
  await change([ticket("t1", "open"), ticket("t2", "open", "t2", 4)]);
  await reads("total", "5");
});
