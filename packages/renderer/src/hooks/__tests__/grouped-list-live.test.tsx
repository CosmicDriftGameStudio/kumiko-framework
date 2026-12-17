// A grouped (related) list follows foreign changes: group counts, rows of an open group, and the
// group stays open. Same hooks the grouped related list runs on.

import { describe, expect, test } from "bun:test";
import { useEffect } from "react";
import { ListGroupPageBridges } from "../../components/list-group-page-bridges.tsx";
import { DispatcherProvider, type LiveEventSubscriber, LiveEventsProvider } from "../../index.ts";
import {
  act,
  createMockDispatcher,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import { useListAggregates } from "../use-list-aggregates.ts";

const QUERY = "crm:query:ticket:list";
const PAYLOAD = {};

type Ticket = { id: string; status: string };

function GroupedProbe(): React.ReactNode {
  const aggregates = useListAggregates({
    queryType: QUERY,
    payload: PAYLOAD,
    table: undefined,
    groupField: "status",
    pageSize: 50,
    paging: "cursor",
    translate: (key: string) => key,
  });
  const group = aggregates.serverGroups?.groups[0];
  const { onHeaderVisible } = aggregates.serverGroups ?? {};
  const groupKey = group?.key;
  useEffect(() => {
    if (groupKey !== undefined) onHeaderVisible?.(groupKey);
  }, [groupKey, onHeaderVisible]);
  return (
    <>
      <ListGroupPageBridges {...aggregates.groupPages} />
      <span data-testid="count">{group?.count ?? "none"}</span>
      <span data-testid="collapsed">{String(group?.collapsed)}</span>
      <span data-testid="rows">{aggregates.rows.map((row) => String(row["id"])).join(",")}</span>
    </>
  );
}

describe("grouped list live", () => {
  test("a foreign change updates the group count and rows, and the open group stays open", async () => {
    let tickets: Ticket[] = [{ id: "t1", status: "open" }];
    const listeners = new Set<() => void>();
    const subscribe: LiveEventSubscriber = (entity, listener) => {
      if (entity !== "ticket") return () => {};
      const fire = (): void =>
        listener({
          type: entity,
          data: {
            aggregateType: entity,
            eventType: "ticket.created",
            createdAt: "2026-08-21T12:30:00.000Z",
          },
        });
      listeners.add(fire);
      return () => listeners.delete(fire);
    };
    const dispatcher = createMockDispatcher({
      query: (async (_type: string, payload: unknown) => {
        const { aggregate } = payload as { readonly aggregate?: unknown };
        if (aggregate !== undefined) {
          return {
            isSuccess: true,
            data: { groups: [{ key: "open", count: tickets.length, measures: [] }] },
          };
        }
        return { isSuccess: true, data: { rows: tickets, nextCursor: null } };
      }) as never,
    });
    render(
      <LiveEventsProvider value={subscribe}>
        <DispatcherProvider dispatcher={dispatcher}>
          <GroupedProbe />
        </DispatcherProvider>
      </LiveEventsProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("rows").textContent).toBe("t1"));
    expect(screen.getByTestId("count").textContent).toBe("1");

    tickets = [...tickets, { id: "t2", status: "open" }];
    act(() => {
      for (const fire of listeners) fire();
    });

    await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("2"));
    await waitFor(() => expect(screen.getByTestId("rows").textContent).toBe("t1,t2"));
    expect(screen.getByTestId("collapsed").textContent).toBe("false");
  });
});
