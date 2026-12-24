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
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import { createLiveFeed, type Row, row } from "./_list-rows-stage.tsx";
import { plainPrimitives, press } from "./_screen-stage.tsx";

const ticket = (id: string, status: string, name = id, version = 1) =>
  row(id, version, name, { status });
const { Button } = plainPrimitives;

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
  const { groups = [], onHeaderVisible, onToggle } = serverGroups ?? {};
  const keys = groups.map((group) => group.key).join(",");
  useEffect(() => {
    for (const key of keys.split(",").filter(Boolean)) onHeaderVisible?.(key);
  }, [keys, onHeaderVisible]);
  return (
    <>
      <ListGroupPageBridges {...groupPages} />
      {groups.map(({ key, count, collapsed }) => (
        <Button key={key} testId={`group-${key}`} onClick={() => onToggle?.(key)}>
          {`${count}|${collapsed ? "closed" : "open"}`}
        </Button>
      ))}
      <span data-testid="total">{String(totals?.measures[0]?.value)}</span>
      <span data-testid="rows">{rows.map((shown) => String(shown["name"])).join(",")}</span>
      <Button testId="waiting" onClick={() => void calm?.show()}>
        {calm?.waiting.count}
      </Button>
    </>
  );
}

type Asked = { aggregate?: { groupBy?: string }; filters?: { field: string; value: string }[] };

const text = (id: string) => screen.getByTestId(id).textContent;
const reads = (id: string, shown: string) => waitFor(() => expect(text(id)).toBe(shown));

async function openTickets(tickets: Row[], groupField?: "status") {
  const server = { tickets, calls: 0, gate: undefined as Promise<void> | undefined };
  const feed = createLiveFeed();
  const answer = async (payload: unknown): Promise<QueryResult> => {
    server.calls += 1;
    const { aggregate, filters }: Asked = Object(payload);
    if (aggregate === undefined) {
      const wanted = filters?.find(({ field }) => field === "status")?.value;
      const rows = server.tickets.filter(({ status }) => status === wanted);
      return { isSuccess: true, data: { rows, nextCursor: null } };
    }
    const byKey = Map.groupBy(server.tickets, ({ status }) => (aggregate.groupBy ? status : null));
    const groups = [...byKey].map(([key, members]) => {
      const sum = members.reduce((total, { version }) => total + Number(version), 0);
      return { key, count: members.length, measures: [sum] };
    });
    // Read first, answered later: what changes in between is not in this answer.
    await server.gate;
    return { isSuccess: true, data: { groups } };
  };
  const dispatcher = createMockDispatcher({
    query: (_type, payload) => answer(payload),
    queryBatch: (queries) => Promise.all(queries.map(({ payload }) => answer(payload))),
  });
  render(
    <LiveEventsProvider value={feed.subscribe}>
      <DispatcherProvider dispatcher={dispatcher}>
        <AggregatesProbe groupField={groupField} />
      </DispatcherProvider>
    </LiveEventsProvider>,
  );
  await reads("rows", groupField ? tickets.map(({ name }) => name).join(",") : "");
  return {
    server,
    /** The server now holds `next`, a signal arrives and the list has asked again. */
    async change(next: Row[]) {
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
    const { change } = await openTickets([t1, t2], "status");
    await change([ticket("t1", "open", "uno", 2), t2]);
    await reads("rows", "uno,t2");
    expect(text("waiting")).toBe("0");
    expect(text("group-open")).toBe("2|open");
  });

  test("a closed group shows its new count at once", async () => {
    const { change } = await openTickets([t1, ticket("t2", "done")], "status");
    await reads("group-done", "1|open");
    await press("group-done");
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
    const { change } = await openTickets(initial, "status");
    await change(next);
    await reads("waiting", "1");
    expect(text("group-open")).toBe(groupBefore);
    expect(text("rows")).toBe(rowsBefore);

    await press("waiting");
    await reads("rows", rowsAfter);
    expect(text("group-open")).toBe(groupAfter);
    expect(text("waiting")).toBe("0");
  });

  test("a completely new group waits behind the notice and the groups keep their state", async () => {
    const { change } = await openTickets([t1], "status");
    await reads("group-open", "1|open");
    await change([t1, ticket("t5", "new")]);
    await reads("waiting", "1");
    expect(screen.queryByTestId("group-new")).toBeNull();
    expect(text("group-open")).toBe("1|open");

    await press("waiting");
    await reads("group-new", "1|open");
    expect(text("group-open")).toBe("1|open");
  });

  test("the click drops the notice even when the reloaded answer equals the old one", async () => {
    const { change, server } = await openTickets([t1], "status");
    await change([t1, t2]);
    await reads("waiting", "1");

    server.tickets = [t1];
    await press("waiting");
    await reads("waiting", "0");
    expect(text("rows")).toBe("t1");
    expect(text("group-open")).toBe("1|open");
  });

  test("a change that lands while the click reloads raises the notice again", async () => {
    const { change, server } = await openTickets([t1], "status");
    const withNewGroup = [t1, ticket("t2", "new")];
    await change(withNewGroup);
    await reads("waiting", "1");

    const { promise, resolve } = Promise.withResolvers<void>();
    server.gate = promise;
    const asked = server.calls;
    await press("waiting");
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
  const { change } = await openTickets([ticket("t1", "open")]);
  await reads("total", "1");
  await change([ticket("t1", "open"), ticket("t2", "open", "t2", 4)]);
  await reads("total", "5");
});
