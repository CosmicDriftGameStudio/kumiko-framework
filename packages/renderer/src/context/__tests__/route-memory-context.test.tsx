import { afterEach, describe, expect, test } from "bun:test";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  createRouteMemoryStore,
  RouteMemoryScope,
  useRouteMemoryState,
} from "../route-memory-context.tsx";

afterEach(cleanup);

describe("route memory store", () => {
  test("keeps values per route and slot", () => {
    const store = createRouteMemoryStore();
    store.write("a", "x", 1);
    store.write("b", "x", 2);
    expect(store.read("a", "x")).toBe(1);
    expect(store.read("b", "x")).toBe(2);
    expect(store.read("a", "other")).toBeUndefined();
  });

  test("clearing the last slot forgets the route", () => {
    const store = createRouteMemoryStore();
    store.write("a", "x", 1);
    store.clear("a", "x");
    expect(store.read("a", "x")).toBeUndefined();
  });

  test("prune drops the routes that left the stack and keeps the others", () => {
    const store = createRouteMemoryStore();
    store.write("kept", "x", 1);
    store.write("popped", "x", 2);
    store.prune(new Set(["kept"]));
    expect(store.read("kept", "x")).toBe(1);
    expect(store.read("popped", "x")).toBeUndefined();
    store.prune(new Set());
    expect(store.read("kept", "x")).toBeUndefined();
  });
});

const isNumber = (value: unknown): value is number => typeof value === "number";

function Counter(): ReactNode {
  const [count, setCount] = useRouteMemoryState("count", 0, isNumber);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      {`count ${count}`}
    </button>
  );
}

describe("useRouteMemoryState", () => {
  test("without a scope it is plain state", () => {
    render(<Counter />);
    act(() => screen.getByRole("button").click());
    screen.getByText("count 1");
  });

  test("a remount in the same route starts from what the route remembered", () => {
    const store = createRouteMemoryStore();
    const first = render(
      <RouteMemoryScope store={store} routeKey="r1">
        <Counter />
      </RouteMemoryScope>,
    );
    act(() => screen.getByRole("button").click());
    first.unmount();
    render(
      <RouteMemoryScope store={store} routeKey="r1">
        <Counter />
      </RouteMemoryScope>,
    );
    screen.getByText("count 1");
  });

  test("a pruned route starts fresh", () => {
    const store = createRouteMemoryStore();
    store.write("r1", "count", 5);
    store.prune(new Set());
    render(
      <RouteMemoryScope store={store} routeKey="r1">
        <Counter />
      </RouteMemoryScope>,
    );
    screen.getByText("count 0");
  });
});
