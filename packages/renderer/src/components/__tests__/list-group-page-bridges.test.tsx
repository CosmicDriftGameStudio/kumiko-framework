import { expect, test } from "bun:test";
import { act, render } from "@testing-library/react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createMockDispatcher } from "../../testing.ts";
import { ListGroupPageBridges } from "../list-group-page-bridges.tsx";

test("after a reset the rows of the previous filter are not reported for the same page", async () => {
  const reportedUnder: string[] = [];
  const oldRows = { rows: [{ id: "old" }], nextCursor: "cursor-old" };
  // Only the old filter is ever answered.
  const dispatcher = createMockDispatcher({
    query: (_type, payload) =>
      JSON.stringify(payload) === '{"filter":"old"}'
        ? { isSuccess: true, data: oldRows }
        : new Promise(() => {}),
  });
  const bridges = (filter: string) => (
    <DispatcherProvider dispatcher={dispatcher}>
      <ListGroupPageBridges
        queryType="f:query:x:list"
        requests={[{ pageKey: "open#0", payload: { filter } }]}
        onResult={() => reportedUnder.push(filter)}
        refreshNonce={0}
        resetKey={filter}
      />
    </DispatcherProvider>
  );

  const view = render(bridges("old"));
  await act(async () => {});
  expect(reportedUnder).toContain("old");
  await act(async () => view.rerender(bridges("new")));
  expect(reportedUnder).not.toContain("new");
});
