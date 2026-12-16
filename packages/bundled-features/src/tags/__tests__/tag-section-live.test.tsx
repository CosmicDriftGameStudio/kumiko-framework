// A colleague assigning a tag shows up on an open record without a reload.

import { describe, expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  PrimitivesProvider,
  TokensProvider,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, defaultTokens } from "@cosmicdrift/kumiko-renderer/web";
import { act, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { TagsQueries } from "../web/constants.ts";
import { defaultTranslations } from "../web/i18n.ts";
import { TagSection } from "../web/tag-section.tsx";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

const tokens = {
  tokens: defaultTokens,
  mode: "light" as const,
  setMode: () => {},
  toggleMode: () => {},
};

describe("TagSection live", () => {
  test("a tag assigned by someone else appears as a chip", async () => {
    let assigned: readonly string[] = [];
    const listeners: ((event: Parameters<Parameters<LiveEventSubscriber>[1]>[0]) => void)[] = [];
    const subscribe: LiveEventSubscriber = (entity, listener) => {
      if (entity === "tag-assignment") listeners.push(listener);
      return () => {};
    };
    const dispatcher = createMockDispatcher({
      write: async () => ({ isSuccess: true, data: null }),
      query: async (type: string) => {
        if (type === TagsQueries.tagList) {
          return { isSuccess: true, data: { rows: [{ id: "t1", name: "Urgent", color: null }] } };
        }
        if (type === TagsQueries.assignmentList) {
          return {
            isSuccess: true,
            data: {
              rows: assigned.map((tagId) => ({ tagId, entityType: "note", entityId: "n1" })),
            },
          };
        }
        return { isSuccess: true, data: null };
      },
      batch: async () => ({ isSuccess: true, results: [] }),
    });
    const view = render(<TagSection entityName="note" entityId="n1" />, {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <TokensProvider value={tokens}>
          <LocaleProvider
            resolver={createStaticLocaleResolver()}
            fallbackBundles={[defaultTranslations, kumikoDefaultTranslations]}
          >
            <PrimitivesProvider value={defaultPrimitives}>
              <LiveEventsProvider value={subscribe}>
                <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
              </LiveEventsProvider>
            </PrimitivesProvider>
          </LocaleProvider>
        </TokensProvider>
      ),
    });
    await waitFor(() => view.getByTestId("tags-section"));
    expect(view.queryByTestId("tag-chip")).toBeNull();

    assigned = ["t1"];
    act(() => {
      for (const listener of listeners) {
        listener({
          type: "tag-assignment",
          data: {
            aggregateType: "tag-assignment",
            eventType: "tag-assignment.created",
            createdAt: "2026-08-21T12:30:00.000Z",
          },
        });
      }
    });

    await waitFor(() => expect(view.getByTestId("tag-chip").textContent).toBe("Urgent"));
  });
});
