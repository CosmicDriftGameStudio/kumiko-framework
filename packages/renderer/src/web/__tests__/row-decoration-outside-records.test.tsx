// A decoration may count records that are no rows of the list, like the parts of a listed product.

import { expect, test } from "bun:test";
import { useRowDecoration } from "../../app/use-row-decoration.ts";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { act, createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const ROWS = [{ id: "a" }];

function Decorated({ unshownChanges }: { readonly unshownChanges: number }) {
  const rows = useRowDecoration({ query: "shop:query:decorate" }, ROWS, ROWS, "k1", {
    unshownChanges,
  });
  return <p data-testid="out">{rows.map((row) => String(row["stage"])).join(",")}</p>;
}

function openList() {
  const server = { stage: "none down", calls: 0 };
  const dispatcher = createMockDispatcher({
    query: async () => {
      server.calls += 1;
      return { isSuccess: true, data: { rows: [{ id: "a", stage: server.stage }] } };
    },
  });
  const tree = (unshownChanges: number | undefined) => (
    <DispatcherProvider dispatcher={dispatcher} retainedAnswers={5}>
      {unshownChanges !== undefined && <Decorated unshownChanges={unshownChanges} />}
    </DispatcherProvider>
  );
  const view = render(tree(0));
  return { server, show: (unshownChanges?: number) => view.rerender(tree(unshownChanges)) };
}

const shows = (text: string) =>
  waitFor(() => expect(screen.getByTestId("out").textContent).toBe(text));

test("a changed record that is no row asks again, also after an unchanged answer", async () => {
  const { server, show } = openList();
  await shows("none down");

  show(1);
  await waitFor(() => expect(server.calls).toBe(2));
  server.stage = "1 down";
  show(2);
  await shows("1 down");
  expect(server.calls).toBe(3);
});

test("a reopened list shows the kept decoration first and then the fresh one", async () => {
  const { server, show } = openList();
  await shows("none down");

  show(undefined);
  // The hub lets go of an entry in a microtask.
  await act(async () => {});
  server.stage = "1 down";
  show(0);
  expect(screen.getByTestId("out").textContent).toBe("none down");
  await shows("1 down");
});
