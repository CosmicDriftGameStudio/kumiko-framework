import { expect, test } from "bun:test";

await import("../test-setup/react-native-web-alias.ts");
const { createAppStateVisibilityStore } = await import("../app-state-visibility.ts");
type AppStateStatus = import("react-native").AppStateStatus;

function openStore() {
  let current: AppStateStatus = "active";
  const listeners = new Set<(state: AppStateStatus) => void>();
  const store = createAppStateVisibilityStore({
    current: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  const move = (next: AppStateStatus) => {
    current = next;
    for (const listener of listeners) listener(next);
  };
  return { store, listeners, move };
}

test("active and iOS inactive are visible, background is hidden", () => {
  const { store, move } = openStore();
  expect(store.getSnapshot()).toBe("visible");
  move("inactive");
  expect(store.getSnapshot()).toBe("visible");
  move("background");
  expect(store.getSnapshot()).toBe("hidden");
  move("active");
  expect(store.getSnapshot()).toBe("visible");
});

test("listeners hear every change and stop after unsubscribe", () => {
  const { store, listeners, move } = openStore();
  let heard = 0;
  const stop = store.subscribe(() => {
    heard += 1;
  });
  move("background");
  move("active");
  expect(heard).toBe(2);
  stop();
  move("background");
  expect(heard).toBe(2);
  expect(listeners.size).toBe(0);
});
