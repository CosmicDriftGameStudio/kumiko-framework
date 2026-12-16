import { describe, expect, test } from "bun:test";

await import("../test-setup/react-native-web-alias.ts");
const { createAppStateVisibilityStore } = await import("../app-state-visibility.ts");
type AppStateStatus = import("react-native").AppStateStatus;
type AppStateSource = import("../app-state-visibility.ts").AppStateSource;

function fakeSource(initial: AppStateStatus) {
  let current = initial;
  const listeners = new Set<(state: AppStateStatus) => void>();
  const source: AppStateSource = {
    current: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    listeners,
    move: (next: AppStateStatus) => {
      current = next;
      for (const listener of listeners) listener(next);
    },
  };
}

describe("createAppStateVisibilityStore", () => {
  test("active and iOS inactive are visible, background is hidden", () => {
    const fake = fakeSource("active");
    const store = createAppStateVisibilityStore(fake.source);
    expect(store.getSnapshot()).toBe("visible");
    fake.move("inactive");
    expect(store.getSnapshot()).toBe("visible");
    fake.move("background");
    expect(store.getSnapshot()).toBe("hidden");
    fake.move("active");
    expect(store.getSnapshot()).toBe("visible");
  });

  test("listeners hear every change and stop after unsubscribe", () => {
    const fake = fakeSource("active");
    const store = createAppStateVisibilityStore(fake.source);
    let heard = 0;
    const stop = store.subscribe(() => {
      heard += 1;
    });
    fake.move("background");
    fake.move("active");
    expect(heard).toBe(2);
    stop();
    fake.move("background");
    expect(heard).toBe(2);
    expect(fake.listeners.size).toBe(0);
  });
});
