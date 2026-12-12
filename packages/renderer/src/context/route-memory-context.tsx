import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";

/** In-memory only, never persisted: what a page keeps while its navigation is rebuilt (a window resize swaps the layout). */
export type RouteMemoryStore = {
  readonly read: (routeKey: string, slot: string) => unknown;
  readonly write: (routeKey: string, slot: string, value: unknown) => void;
  readonly clear: (routeKey: string, slot: string) => void;
  /** Drops every route that is not in `liveRouteKeys`; no keys drops all. */
  readonly prune: (liveRouteKeys: ReadonlySet<string>) => void;
};

export function createRouteMemoryStore(): RouteMemoryStore {
  const routes = new Map<string, Map<string, unknown>>();
  return {
    read: (routeKey, slot) => routes.get(routeKey)?.get(slot),
    write: (routeKey, slot, value) => {
      const slots = routes.get(routeKey) ?? new Map<string, unknown>();
      slots.set(slot, value);
      routes.set(routeKey, slots);
    },
    clear: (routeKey, slot) => {
      const slots = routes.get(routeKey);
      if (slots === undefined) return;
      slots.delete(slot);
      if (slots.size === 0) routes.delete(routeKey);
    },
    prune: (liveRouteKeys) => {
      for (const routeKey of [...routes.keys()]) {
        if (!liveRouteKeys.has(routeKey)) routes.delete(routeKey);
      }
    },
  };
}

export type RouteMemory = {
  readonly read: (slot: string) => unknown;
  readonly write: (slot: string, value: unknown) => void;
  readonly clear: (slot: string) => void;
};

// Without a provider (web) there is no memory: pages behave as they always did.
const RouteMemoryContext = createContext<RouteMemory | undefined>(undefined);

export function RouteMemoryScope({
  store,
  routeKey,
  children,
}: {
  readonly store: RouteMemoryStore;
  readonly routeKey: string;
  readonly children: ReactNode;
}): ReactNode {
  const memory = useMemo(
    (): RouteMemory => ({
      read: (slot) => store.read(routeKey, slot),
      write: (slot, value) => store.write(routeKey, slot, value),
      clear: (slot) => store.clear(routeKey, slot),
    }),
    [store, routeKey],
  );
  return <RouteMemoryContext value={memory}>{children}</RouteMemoryContext>;
}

/** The page's memory, or undefined outside a navigation that keeps one. */
export function useRouteMemory(): RouteMemory | undefined {
  return useContext(RouteMemoryContext);
}

/** Like `useState`, but the value survives the page being rebuilt; `isT` guards what the memory hands back. */
export function useRouteMemoryState<T>(
  slot: string,
  initial: T,
  isT: (value: unknown) => value is T,
): readonly [T, (next: T) => void] {
  const memory = useRouteMemory();
  const [value, setValue] = useState<T>(() => {
    const remembered = memory?.read(slot);
    return isT(remembered) ? remembered : initial;
  });
  const set = useCallback(
    (next: T) => {
      memory?.write(slot, next);
      setValue(next);
    },
    [memory, slot],
  );
  return [value, set];
}
