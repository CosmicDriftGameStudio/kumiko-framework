// Test helper: a hand-driven live event feed plus the provider stack bundled web sections need.

import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  PrimitivesProvider,
  TokensProvider,
  type TranslationsByLocale,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives, defaultTokens } from "@cosmicdrift/kumiko-renderer/web";
import { act } from "@testing-library/react";
import type { ReactNode } from "react";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

export type LiveFeed = {
  readonly subscribe: LiveEventSubscriber;
  readonly emit: (entity: string) => void;
};

export function createLiveFeed(): LiveFeed {
  const listeners = new Map<string, Set<(entity: string) => void>>();
  return {
    subscribe: (entity, listener) => {
      const set = listeners.get(entity) ?? new Set();
      listeners.set(entity, set);
      const wrapped = (): void =>
        listener({
          type: entity,
          data: {
            aggregateType: entity,
            eventType: `${entity}.changed`,
            createdAt: "2026-08-21T12:30:00.000Z",
          },
        });
      set.add(wrapped);
      return () => set.delete(wrapped);
    },
    emit: (entity) => {
      act(() => {
        for (const listener of listeners.get(entity) ?? []) listener(entity);
      });
    },
  };
}

const tokens = {
  tokens: defaultTokens,
  mode: "light" as const,
  setMode: () => {},
  toggleMode: () => {},
};

export function liveWrapper(
  feed: LiveFeed,
  dispatcher: Dispatcher,
  translations: TranslationsByLocale,
): (props: { readonly children: ReactNode }) => ReactNode {
  return ({ children }) => (
    <TokensProvider value={tokens}>
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[translations, kumikoDefaultTranslations]}
      >
        <PrimitivesProvider value={defaultPrimitives}>
          <LiveEventsProvider value={feed.subscribe}>
            <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
          </LiveEventsProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>
  );
}
