// Shared by the widget tests: queried lists, live events, picked files, stubbed browser properties.
import { afterEach, beforeEach, expect } from "bun:test";
import type { ComponentProps, ReactNode } from "react";
import type { Dispatcher, QueryResult } from "../../../headless/index.ts";
import {
  DispatcherProvider,
  type LiveEvent,
  type LiveEventSubscriber,
  LiveEventsProvider,
} from "../../../index.ts";
import {
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../__tests__/test-utils.tsx";
import { InfinityList } from "../infinity-list.tsx";

/** Call once per file or `describe`; every property stubbed through the result is put back. */
export function stubsRestoredAfterEach() {
  const restores: Array<() => void> = [];
  afterEach(() => {
    for (const restore of restores.splice(0).reverse()) restore();
  });
  return (target: object, name: string, stub: PropertyDescriptor): void => {
    const original = Object.getOwnPropertyDescriptor(target, name);
    restores.push(() => {
      if (original === undefined) Reflect.deleteProperty(target, name);
      else Object.defineProperty(target, name, original);
    });
    Object.defineProperty(target, name, { configurable: true, ...stub });
  };
}

export function pick(input: HTMLElement, ...files: readonly File[]): void {
  Object.defineProperty(input, "files", { value: files, configurable: true });
  fireEvent.change(input);
}

export function renderWithDispatcher(
  ui: ReactNode,
  dispatcher: Dispatcher,
  live?: LiveEventSubscriber,
) {
  const wrap = (node: ReactNode) => (
    <DispatcherProvider dispatcher={dispatcher}>
      {live ? <LiveEventsProvider value={live}>{node}</LiveEventsProvider> : node}
    </DispatcherProvider>
  );
  const { container, rerender } = render(wrap(ui));
  return { container, rerender: (next: ReactNode) => rerender(wrap(next)) };
}

export const success = (data: unknown): QueryResult => ({ isSuccess: true, data });

export const failure: QueryResult = {
  isSuccess: false,
  error: { code: "internal", httpStatus: 500, message: "kaputt", i18nKey: "errors.internal" },
};

/** The nth query gets the nth result; the last one repeats. */
export function serve(...results: [QueryResult, ...QueryResult[]]) {
  const payloads: unknown[] = [];
  const dispatcher = createMockDispatcher({
    query: async (_type: string, payload: unknown) => {
      payloads.push(payload);
      return results[Math.min(payloads.length, results.length) - 1] ?? results[0];
    },
  });
  return { dispatcher, payloads };
}

/** Every query stays pending until the test resolves it. */
export function pending() {
  const payloads: unknown[] = [];
  const resolvers: Array<(result: QueryResult) => void> = [];
  const dispatcher = createMockDispatcher({
    query: (_type: string, payload: unknown) =>
      new Promise<QueryResult>((resolve) => {
        payloads.push(payload);
        resolvers.push(resolve);
      }),
  });
  return { dispatcher, payloads, resolvers };
}

type Row = { readonly id: string; readonly subject: string };
type Page = { readonly rows: readonly Row[]; readonly nextCursor: string | null };
export type ListProps = Partial<ComponentProps<typeof InfinityList<Page, Row>>>;

export function inbox(props: ListProps = {}) {
  return (
    <InfinityList<Page, Row>
      query="inbox:query:message:list"
      rows={(data) => data.rows}
      nextCursor={(data) => data.nextCursor}
      rowId={(row) => row.id}
      renderRow={(row) => <span>{row.subject}</span>}
      testId="inbox"
      {...props}
    />
  );
}

export const row = (id: string, subject: string): Row => ({ id, subject });

export const page = (rows: readonly Row[], nextCursor: string | null = null) =>
  success({ rows, nextCursor });

export const shows = (text: string) => waitFor(() => screen.getByText(text));

/** `inject` reaches the subscribers of an event's aggregate type, as in production. */
export function makeFakeLiveEvents() {
  const listeners = new Set<{ entity: string; notify: (event: LiveEvent) => void }>();
  const subscriber: LiveEventSubscriber = (entity, notify) => {
    const entry = { entity, notify };
    listeners.add(entry);
    return () => {
      listeners.delete(entry);
    };
  };
  const inject = (type: string, ...burst: readonly LiveEvent["data"][]) => {
    for (const data of burst) {
      for (const { entity, notify } of listeners) {
        if (entity === data.aggregateType) notify({ type, data });
      }
    }
  };
  return { subscriber, inject };
}

/** Call once per file: stands in for scrolling, `fire` makes the list's sentinel visible. */
export function stubIntersectionsBeforeEach() {
  type Callback = (entries: readonly { isIntersecting: boolean }[]) => void;
  const active = new Set<Callback>();
  const stubProperty = stubsRestoredAfterEach();
  beforeEach(() => {
    active.clear();
    const value = class {
      constructor(private readonly callback: Callback) {
        active.add(callback);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {
        active.delete(this.callback);
      }
    };
    stubProperty(globalThis, "IntersectionObserver", { writable: true, value });
  });
  const fire = () => {
    for (const callback of active) callback([{ isIntersecting: true }]);
  };
  return {
    fire,
    // Waiting for the row alone races the effect that registers the observer.
    fireOnceObserved: async () => {
      await waitFor(() => expect(active.size).toBe(1));
      fire();
    },
  };
}
