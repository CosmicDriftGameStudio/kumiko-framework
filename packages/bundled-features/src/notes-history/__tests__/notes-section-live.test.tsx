// A colleague's note arriving by live signal must not disturb a note being typed.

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
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { NotesHistoryQueries } from "../web/constants.ts";
import { defaultTranslations } from "../web/i18n.ts";
import { NotesSection } from "../web/notes-section.tsx";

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

function noteRow(id: string, body: string, authorName: string) {
  return {
    id,
    entityType: "contact",
    entityId: "contact-1",
    authorId: "01a0244b-71f2-76e4-854f-e360584f01e9",
    authorName,
    body,
    insertedAt: "2026-08-21T12:28:41.580Z",
  };
}

describe("NotesSection live", () => {
  test("a foreign note appears while the typed draft keeps its textarea, value and focus", async () => {
    let rows = [noteRow("note-1", "First note", "Jamie Vance")];
    const listeners: ((event: Parameters<Parameters<LiveEventSubscriber>[1]>[0]) => void)[] = [];
    const subscribe: LiveEventSubscriber = (_entity, listener) => {
      listeners.push(listener);
      return () => {};
    };
    const dispatcher = createMockDispatcher({
      write: async () => ({ isSuccess: true, data: null }),
      query: async (type: string) =>
        type === NotesHistoryQueries.noteList
          ? { isSuccess: true, data: { rows } }
          : { isSuccess: true, data: null },
      batch: async () => ({ isSuccess: true, results: [] }),
    });
    const view = render(<NotesSection entityName="contact" entityId="contact-1" />, {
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
    await waitFor(() => view.getByTestId("notes-section-row-note-1"));

    const textarea = view.container.querySelector("textarea");
    if (textarea === null) throw new Error("no textarea rendered");
    textarea.focus();
    fireEvent.change(textarea, { target: { value: "half typed" } });
    textarea.setSelectionRange(4, 4);

    rows = [noteRow("note-2", "Colleague note", "Alex Roe"), ...rows];
    act(() => {
      for (const listener of listeners) {
        listener({
          type: "note-entry",
          data: {
            aggregateType: "note-entry",
            eventType: "note-entry.created",
            createdAt: "2026-08-21T12:30:00.000Z",
          },
        });
      }
    });

    await waitFor(() => view.getByTestId("notes-section-row-note-2"));
    expect(view.getByTestId("notes-section-meta-note-2").textContent).toContain("Alex Roe");
    const same = view.container.querySelector("textarea");
    expect(same).toBe(textarea);
    expect(same?.value).toBe("half typed");
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionStart).toBe(4);
  });
});
