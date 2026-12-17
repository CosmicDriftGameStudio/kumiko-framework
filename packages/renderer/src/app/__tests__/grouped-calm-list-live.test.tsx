import { describe, expect, test } from "bun:test";
import { useEffect } from "react";
import { ListGroupPageBridges } from "../../components/list-group-page-bridges.tsx";
import { useListAggregates } from "../../hooks/use-list-aggregates.ts";
import { DispatcherProvider, type LiveEventSubscriber, LiveEventsProvider } from "../../index.ts";
import {
  act,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";

// A calm grouped list: live signals compare quietly. Rows of open groups swap in place, a closed
// group shows its new count at once, everything else waits behind the notice. Groups never change
// their open state by themselves.

const QUERY = "crm:query:ticket:list";

type Ticket = { id: string; version: number; status: string; title: string };

const ticket = (id: string, status: string, title = id, version = 1): Ticket => ({
  id,
  version,
  status,
  title,
});

function TotalsProbe(): React.ReactNode {
  const aggregates = useListAggregates({
    queryType: QUERY,
    payload: {},
    table: { totals: [{ field: "version", kind: "sum" }] },
    groupField: undefined,
    pageSize: 50,
    paging: "cursor",
    translate: (key: string) => key,
    calm: true,
  });
  return <span data-testid="total">{String(aggregates.totals?.measures[0]?.value ?? "none")}</span>;
}

function GroupedProbe(): React.ReactNode {
  const aggregates = useListAggregates({
    queryType: QUERY,
    payload: {},
    table: undefined,
    groupField: "status",
    pageSize: 50,
    paging: "cursor",
    translate: (key: string) => key,
    calm: true,
  });
  const groups = aggregates.serverGroups?.groups ?? [];
  const { onHeaderVisible, onToggle } = aggregates.serverGroups ?? {};
  const keys = groups.map((group) => group.key).join(",");
  useEffect(() => {
    for (const key of keys === "" ? [] : keys.split(",")) onHeaderVisible?.(key);
  }, [keys, onHeaderVisible]);
  return (
    <>
      <ListGroupPageBridges {...aggregates.groupPages} />
      {groups.map((group) => (
        <div key={group.key}>
          <span data-testid={`group-${group.key}`}>
            {`${group.count}|${group.collapsed ? "closed" : "open"}`}
          </span>
          <button
            type="button"
            data-testid={`toggle-${group.key}`}
            onClick={() => onToggle?.(group.key)}
          >
            toggle
          </button>
        </div>
      ))}
      <span data-testid="rows">{aggregates.rows.map((row) => String(row["title"])).join(",")}</span>
      <span data-testid="waiting">{aggregates.calm?.waiting.count ?? "none"}</span>
      <button type="button" data-testid="show" onClick={() => void aggregates.calm?.show()}>
        show
      </button>
    </>
  );
}

function setup(initial: Ticket[], options: { totals?: boolean } = {}) {
  const state: { tickets: Ticket[]; calls: number; gate: Promise<void> | undefined } = {
    tickets: initial,
    calls: 0,
    gate: undefined,
  };
  const listeners = new Set<() => void>();
  const subscribe: LiveEventSubscriber = (entity, listener) => {
    if (entity !== "ticket") return () => {};
    const fire = (): void =>
      listener({
        type: entity,
        data: {
          aggregateType: entity,
          eventType: "ticket.updated",
          createdAt: "2026-08-21T12:30:00.000Z",
        },
      });
    listeners.add(fire);
    return () => listeners.delete(fire);
  };
  const answer = async (_type: string, payload: unknown) => {
    state.calls += 1;
    const { aggregate, filters } = payload as {
      readonly aggregate?: { readonly groupBy?: string };
      readonly filters?: readonly { readonly field: string; readonly value: string }[];
    };
    if (aggregate !== undefined && aggregate.groupBy === undefined) {
      const sum = state.tickets.reduce((total, t) => total + t.version, 0);
      return {
        isSuccess: true,
        data: { groups: [{ key: null, count: state.tickets.length, measures: [sum] }] },
      };
    }
    if (aggregate !== undefined) {
      const counts = new Map<string, number>();
      for (const t of state.tickets) counts.set(t.status, (counts.get(t.status) ?? 0) + 1);
      // Read first, answered later: what changes in between is not in this answer.
      await state.gate;
      return {
        isSuccess: true,
        data: {
          groups: [...counts].map(([key, count]) => ({ key, count, measures: [] })),
        },
      };
    }
    const status = filters?.find((filter) => filter.field === "status")?.value;
    return {
      isSuccess: true,
      data: { rows: state.tickets.filter((t) => t.status === status), nextCursor: null },
    };
  };
  const dispatcher = createMockDispatcher({
    query: answer as never,
    queryBatch: (async (queries: readonly { type: string; payload: unknown }[]) => {
      return Promise.all(queries.map((query) => answer(query.type, query.payload)));
    }) as never,
  });
  render(
    <LiveEventsProvider value={subscribe}>
      <DispatcherProvider dispatcher={dispatcher}>
        {options.totals === true ? <TotalsProbe /> : <GroupedProbe />}
      </DispatcherProvider>
    </LiveEventsProvider>,
  );
  const signal = async (): Promise<void> => {
    const before = state.calls;
    act(() => {
      for (const fire of listeners) fire();
    });
    await waitFor(() => expect(state.calls).toBeGreaterThan(before));
    await act(async () => {
      await Promise.resolve();
    });
  };
  return { state, signal };
}

const text = (id: string): string | null => screen.getByTestId(id).textContent;

describe("calm grouped list live", () => {
  test("a changed row of an open group swaps in place and nothing waits", async () => {
    const { state, signal } = setup([ticket("t1", "open", "one"), ticket("t2", "open", "two")]);
    await waitFor(() => expect(text("rows")).toBe("one,two"));

    state.tickets = [ticket("t1", "open", "uno", 2), ticket("t2", "open", "two")];
    await signal();

    await waitFor(() => expect(text("rows")).toBe("uno,two"));
    expect(text("waiting")).toBe("0");
    expect(text("group-open")).toBe("2|open");
  });

  test("a closed group shows its new count at once", async () => {
    const { state, signal } = setup([ticket("t1", "open"), ticket("t2", "done")]);
    await waitFor(() => expect(text("group-done")).toBe("1|open"));
    fireEvent.click(screen.getByTestId("toggle-done"));
    await waitFor(() => expect(text("group-done")).toBe("1|closed"));

    state.tickets = [...state.tickets, ticket("t3", "done")];
    await signal();

    await waitFor(() => expect(text("group-done")).toBe("2|closed"));
    expect(text("waiting")).toBe("0");
  });

  test("an entry of an open group raises the notice, the count follows only after the click, the group stays open", async () => {
    const { state, signal } = setup([ticket("t1", "open")]);
    await waitFor(() => expect(text("rows")).toBe("t1"));

    state.tickets = [...state.tickets, ticket("t9", "open")];
    await signal();

    await waitFor(() => expect(text("waiting")).toBe("1"));
    expect(text("group-open")).toBe("1|open");
    expect(text("rows")).toBe("t1");

    fireEvent.click(screen.getByTestId("show"));
    await waitFor(() => expect(text("rows")).toBe("t1,t9"));
    expect(text("group-open")).toBe("2|open");
    expect(text("waiting")).toBe("0");
  });

  test("a row that left an open group stays shown until the click", async () => {
    const { state, signal } = setup([ticket("t1", "open"), ticket("t2", "open")]);
    await waitFor(() => expect(text("rows")).toBe("t1,t2"));

    state.tickets = [ticket("t2", "open")];
    await signal();

    await waitFor(() => expect(text("waiting")).toBe("1"));
    expect(text("rows")).toBe("t1,t2");
    expect(text("group-open")).toBe("2|open");
  });

  test("a completely new group waits behind the notice and the groups keep their state", async () => {
    const { state, signal } = setup([ticket("t1", "open")]);
    await waitFor(() => expect(text("group-open")).toBe("1|open"));

    state.tickets = [...state.tickets, ticket("t5", "new")];
    await signal();

    await waitFor(() => expect(text("waiting")).toBe("1"));
    expect(screen.queryByTestId("group-new")).toBeNull();
    expect(text("group-open")).toBe("1|open");

    fireEvent.click(screen.getByTestId("show"));
    await waitFor(() => expect(text("group-new")).toBe("1|open"));
    expect(text("group-open")).toBe("1|open");
  });

  test("an ungrouped list keeps its totals live", async () => {
    const { state, signal } = setup([ticket("t1", "open")], { totals: true });
    await waitFor(() => expect(text("total")).toBe("1"));

    state.tickets = [ticket("t1", "open"), ticket("t2", "open", "t2", 4)];
    await signal();

    await waitFor(() => expect(text("total")).toBe("5"));
  });

  test("the click drops the notice even when the reloaded answer equals the old one", async () => {
    const { state, signal } = setup([ticket("t1", "open")]);
    await waitFor(() => expect(text("rows")).toBe("t1"));

    state.tickets = [ticket("t1", "open"), ticket("t9", "open")];
    await signal();
    await waitFor(() => expect(text("waiting")).toBe("1"));

    state.tickets = [ticket("t1", "open")];
    fireEvent.click(screen.getByTestId("show"));

    await waitFor(() => expect(text("waiting")).toBe("0"));
    expect(text("rows")).toBe("t1");
    expect(text("group-open")).toBe("1|open");
  });

  test("a change that lands while the click reloads raises the notice again", async () => {
    const { state, signal } = setup([ticket("t1", "open")]);
    await waitFor(() => expect(text("rows")).toBe("t1"));
    state.tickets = [ticket("t1", "open"), ticket("t2", "new")];
    await signal();
    await waitFor(() => expect(text("waiting")).toBe("1"));

    let release = (): void => {};
    state.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const asked = state.calls;
    fireEvent.click(screen.getByTestId("show"));
    await waitFor(() => expect(state.calls).toBeGreaterThan(asked));
    state.tickets = [...state.tickets, ticket("t3", "late")];
    await signal();
    state.gate = undefined;
    await act(async () => release());

    await waitFor(() => expect(text("group-new")).toBe("1|open"));
    await waitFor(() => expect(text("waiting")).toBe("1"));
    expect(screen.queryByTestId("group-late")).toBeNull();
  });
});
