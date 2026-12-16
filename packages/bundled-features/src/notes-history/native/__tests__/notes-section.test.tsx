// The native entry renders through the neutral primitives; the web primitives stand in for the native ones here,
// the test is about order, states and the absence of write controls.

import { describe, expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  formatWhen,
  kumikoDefaultTranslations,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  PrimitivesProvider,
  TokensProvider,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, defaultTokens } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { NotesHistoryQueries } from "../../web/constants.ts";
import { defaultTranslations, NativeNotesSection, NOTES_SECTION_EXTENSION_NAME } from "../index.ts";

const stubLiveEvents: LiveEventSubscriber = () => () => {};
const stubTokens = {
  tokens: defaultTokens,
  mode: "light" as const,
  setMode: () => {},
  toggleMode: () => {},
};

type NoteFixture = {
  readonly id: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly authorId: string;
  readonly authorName: string | null;
  readonly body: string;
  readonly insertedAt: string;
};

const NEWER: NoteFixture = {
  id: "n2",
  entityType: "flat",
  entityId: "flat-1",
  authorId: "u1",
  authorName: "Jamie Vance",
  body: "Key handed over.\nMeter read: 4711",
  insertedAt: "2026-08-21T12:28:41.580Z",
};
const OLDER: NoteFixture = {
  ...NEWER,
  id: "n1",
  authorName: "Robin Hale",
  body: "Viewing booked.",
  insertedAt: "2026-08-20T09:00:00.000Z",
};

type QueryResult =
  | { readonly isSuccess: true; readonly data: { readonly rows: readonly NoteFixture[] } }
  | {
      readonly isSuccess: false;
      readonly error: {
        readonly code: string;
        readonly httpStatus: number;
        readonly i18nKey: string;
        readonly message: string;
      };
    };

function renderSection(answer: () => QueryResult): ReturnType<typeof render> {
  const dispatcher = createMockDispatcher({
    query: async (type: string) => {
      if (type === NotesHistoryQueries.noteList) return answer();
      return { isSuccess: true, data: null };
    },
    write: async () => ({ isSuccess: true, data: {} }),
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <TokensProvider value={stubTokens}>
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[defaultTranslations, kumikoDefaultTranslations]}
      >
        <PrimitivesProvider value={defaultPrimitives}>
          <LiveEventsProvider value={stubLiveEvents}>
            <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
          </LiveEventsProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>
  );
  return render(<NativeNotesSection entityName="flat" entityId="flat-1" />, { wrapper });
}

describe("native notes section", () => {
  test("exports the shared extension name", () => {
    expect(NOTES_SECTION_EXTENSION_NAME).toBe("NotesSection");
  });

  test("shows the notes newest first with author, date and the whole text", async () => {
    const view = renderSection(() => ({ isSuccess: true, data: { rows: [NEWER, OLDER] } }));
    await waitFor(() => view.getByTestId("notes-section"));
    const rows = view
      .getByTestId("notes-section")
      .querySelectorAll("[data-testid^='notes-section-row-']");
    expect([...rows].map((r) => r.getAttribute("data-testid"))).toEqual([
      "notes-section-row-n2",
      "notes-section-row-n1",
    ]);
    expect(view.getByTestId("notes-section-body-n2").textContent).toBe(NEWER.body);
    const meta = view.getByTestId("notes-section-meta-n2").textContent ?? "";
    expect(meta).toContain("Jamie Vance");
    expect(meta).toContain(formatWhen(NEWER.insertedAt, "en"));
  });

  test("an entity without notes shows the empty text", async () => {
    const view = renderSection(() => ({ isSuccess: true, data: { rows: [] } }));
    await waitFor(() => view.getByTestId("notes-section-empty"));
    expect(view.getByTestId("notes-section-empty").textContent).toBe("No notes yet.");
  });

  test("a failed load shows the error and retries on request", async () => {
    let failing = true;
    const view = renderSection(() =>
      failing
        ? {
            isSuccess: false,
            error: {
              code: "boom",
              httpStatus: 500,
              i18nKey: "kumiko.native.retry",
              message: "boom",
            },
          }
        : { isSuccess: true, data: { rows: [OLDER] } },
    );
    await waitFor(() => view.getByTestId("notes-section-error"));
    failing = false;
    fireEvent.click(view.getByTestId("notes-section-retry"));
    await waitFor(() => view.getByTestId("notes-section-body-n1"));
    expect(view.queryByTestId("notes-section-error")).toBeNull();
  });

  test("renders no write control", async () => {
    const view = renderSection(() => ({ isSuccess: true, data: { rows: [NEWER] } }));
    await waitFor(() => view.getByTestId("notes-section"));
    expect(view.container.querySelector("textarea, input")).toBeNull();
    expect(view.queryByTestId("notes-section-add")).toBeNull();
    expect(view.container.querySelector("button")).toBeNull();
  });
});
