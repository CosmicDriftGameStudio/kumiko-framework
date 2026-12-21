// DOM test for the notes-history entry display: body/meta must render as two
// visually separate lines, the author must never be the raw authorId, and the
// timestamp must be human-formatted — not the concatenated single-line dump
// this test guards against (see notes-section.tsx for the fix).
// Provider wrapper is local — renderer/web → bundled-features forbids importing
// renderer/web test-utils from here.

import { describe, expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  type ExtensionFormRegistry,
  ExtensionFormRegistryProvider,
  type ExtensionSubmitContext,
  type ExtensionSubmitResult,
  formatWhen,
  hasUnsavedInput,
  kumikoDefaultTranslations,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  PrimitivesProvider,
  TokensProvider,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import {
  createMockDispatcher,
  type MockQueryHandler,
  type MockWriteHandler,
} from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, defaultTokens } from "@cosmicdrift/kumiko-renderer/web";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { NotesHistoryHandlers, NotesHistoryQueries } from "../web/constants.ts";
import { defaultTranslations } from "../web/i18n.ts";
import { NotesSection } from "../web/notes-section.tsx";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

const stubLiveEvents: LiveEventSubscriber = () => () => {};
const stubTokens = {
  tokens: defaultTokens,
  mode: "light" as const,
  setMode: () => {},
  toggleMode: () => {},
};
const stubResolver = createStaticLocaleResolver();

type NoteRowFixture = {
  readonly id: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly authorId: string;
  readonly authorName: string | null;
  readonly body: string;
  readonly insertedAt: string;
};

const AUTHOR_ID = "01a0244b-71f2-76e4-854f-e360584f01e9";
const AUTHOR_NAME = "Jamie Vance";
const INSERTED_AT = "2026-08-21T12:28:41.580Z";
const NOTE_BODY = "Vertragsunterlagen per Post verschickt.";

const PII_ERASED_SENTINEL = "[[erased]]";

const NOTE_ROWS: readonly NoteRowFixture[] = [
  {
    id: "note-1",
    entityType: "contact",
    entityId: "contact-1",
    authorId: AUTHOR_ID,
    authorName: AUTHOR_NAME,
    body: NOTE_BODY,
    insertedAt: INSERTED_AT,
  },
  {
    id: "note-2",
    entityType: "contact",
    entityId: "contact-1",
    authorId: "02b1355c-8203-87f5-9650-f471695002f0",
    authorName: null,
    body: "Legacy entry predating authorName.",
    insertedAt: "2026-07-01T09:00:00.000Z",
  },
  {
    id: "note-3",
    entityType: "contact",
    entityId: "contact-1",
    authorId: "03c2466d-9314-98a6-a761-a5827a611301",
    authorName: PII_ERASED_SENTINEL,
    body: "Note whose author was crypto-shredded.",
    insertedAt: "2026-06-15T08:00:00.000Z",
  },
];

function makeDispatcher(queryPayloads: unknown[] = []): Dispatcher {
  const query: MockQueryHandler = async (type: string, payload: unknown) => {
    queryPayloads.push(payload);
    if (type === NotesHistoryQueries.noteList) {
      return { isSuccess: true, data: { rows: NOTE_ROWS } };
    }
    return { isSuccess: true, data: null };
  };
  return createMockDispatcher({
    write: async () => ({ isSuccess: true, data: null }),
    query,
    batch: async () => ({ isSuccess: true, results: [] }),
  });
}

function renderSection(queryPayloads: unknown[] = []): ReturnType<typeof render> {
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <TokensProvider value={stubTokens}>
      <LocaleProvider
        resolver={stubResolver}
        fallbackBundles={[defaultTranslations, kumikoDefaultTranslations]}
      >
        <PrimitivesProvider value={defaultPrimitives}>
          <LiveEventsProvider value={stubLiveEvents}>
            <DispatcherProvider dispatcher={makeDispatcher(queryPayloads)}>
              {children}
            </DispatcherProvider>
          </LiveEventsProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>
  );
  return render(<NotesSection entityName="contact" entityId="contact-1" />, { wrapper });
}

describe("NotesSection — two-card layout", () => {
  test("filters on entityType and entityId server-side", async () => {
    const queryPayloads: unknown[] = [];
    const view = renderSection(queryPayloads);
    await waitFor(() => view.getByTestId("notes-section-history"));

    expect(queryPayloads[0]).toMatchObject({
      filters: [
        { field: "entityType", op: "eq", value: "contact" },
        { field: "entityId", op: "eq", value: "contact-1" },
      ],
    });
  });

  test("renders a 'new note' card and a 'history' card as two separate cards", async () => {
    const view = renderSection();
    await waitFor(() => view.getByTestId("notes-section-history"));

    const newNoteCard = view.getByTestId("notes-section-new");
    const historyCard = view.getByTestId("notes-section-history");
    expect(newNoteCard).not.toBe(historyCard);
    expect(newNoteCard.textContent).toContain("New note");
    expect(historyCard.textContent).toContain("History");
  });

  test("history entries are separated by dividers, not individual borders", async () => {
    const view = renderSection();
    await waitFor(() => view.getByTestId("notes-section-row-note-1"));

    const row = view.getByTestId("notes-section-row-note-1");
    expect(row.className).not.toContain("border");
    const historyCard = view.getByTestId("notes-section-history");
    expect(historyCard.querySelector(".divide-y")).not.toBeNull();
  });
});

describe("NotesSection — entry display", () => {
  test("note body and meta line render as two distinct nodes, not one run-on line", async () => {
    const view = renderSection();
    await waitFor(() => {
      if (view.queryByTestId("notes-section-body-note-1") === null) {
        throw new Error("row not rendered yet");
      }
    });
    const bodyEl = view.getByTestId("notes-section-body-note-1");
    const metaEl = view.getByTestId("notes-section-meta-note-1");
    expect(bodyEl).not.toBe(metaEl);
    expect(bodyEl.textContent).toBe(NOTE_BODY);
    expect(metaEl.textContent).not.toContain(NOTE_BODY);

    const row = view.getByTestId("notes-section-row-note-1");
    expect(row.className).toContain("flex-col");
  });

  test("the row testid prefix matches exactly one node per note, not three", async () => {
    const view = renderSection();
    await waitFor(() => {
      if (view.queryByTestId("notes-section-row-note-1") === null) {
        throw new Error("rows not rendered yet");
      }
    });
    const matches = view.container.querySelectorAll('[data-testid^="notes-section-row-"]');
    expect(matches.length).toBe(NOTE_ROWS.length);
  });

  test("a stamped authorName renders as the author, never the raw authorId", async () => {
    const view = renderSection();
    await waitFor(() => {
      if (view.queryByTestId("notes-section-meta-note-1") === null) {
        throw new Error("row not rendered yet");
      }
    });
    const metaEl = view.getByTestId("notes-section-meta-note-1");
    expect(metaEl.textContent).not.toContain(AUTHOR_ID);
    expect(metaEl.textContent).toContain(AUTHOR_NAME);
  });

  test("a null authorName (legacy row) renders the placeholder", async () => {
    const view = renderSection();
    await waitFor(() => {
      if (view.queryByTestId("notes-section-meta-note-2") === null) {
        throw new Error("row not rendered yet");
      }
    });
    const metaEl = view.getByTestId("notes-section-meta-note-2");
    expect(metaEl.textContent).toContain("Unknown author");
  });

  test("a shredded authorName sentinel renders the placeholder, never [[erased]]", async () => {
    const view = renderSection();
    await waitFor(() => {
      if (view.queryByTestId("notes-section-meta-note-3") === null) {
        throw new Error("row not rendered yet");
      }
    });
    const metaEl = view.getByTestId("notes-section-meta-note-3");
    expect(metaEl.textContent).toContain("Unknown author");
    expect(metaEl.textContent).not.toContain(PII_ERASED_SENTINEL);
  });

  test("date renders formatted, never the raw ISO timestamp", async () => {
    const view = renderSection();
    await waitFor(() => {
      if (view.queryByTestId("notes-section-meta-note-1") === null) {
        throw new Error("row not rendered yet");
      }
    });
    const metaEl = view.getByTestId("notes-section-meta-note-1");
    expect(metaEl.textContent).not.toContain(INSERTED_AT);
    expect(metaEl.textContent).toContain(formatWhen(INSERTED_AT, stubResolver.locale()));
  });
});

function makeWriteCapturingDispatcher(): {
  readonly dispatcher: Dispatcher;
  readonly writes: { readonly type: string; readonly payload: unknown }[];
} {
  const writes: { type: string; payload: unknown }[] = [];
  const query: MockQueryHandler = async (type: string) => {
    if (type === NotesHistoryQueries.noteList) {
      return { isSuccess: true, data: { rows: [] } };
    }
    return { isSuccess: true, data: null };
  };
  const write: MockWriteHandler = async (type: string, payload: unknown) => {
    writes.push({ type, payload });
    return { isSuccess: true, data: null };
  };
  return {
    dispatcher: createMockDispatcher({
      write,
      query,
      batch: async () => ({ isSuccess: true, results: [] }),
    }),
    writes,
  };
}

function renderSectionWith(dispatcher: Dispatcher): ReturnType<typeof render> {
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <TokensProvider value={stubTokens}>
      <LocaleProvider
        resolver={stubResolver}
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
  return render(<NotesSection entityName="contact" entityId="contact-1" />, { wrapper });
}

function requireTextarea(container: HTMLElement): HTMLTextAreaElement {
  const textarea = container.querySelector("textarea");
  if (textarea === null) throw new Error("no textarea rendered");
  return textarea;
}

describe("NotesSection — Ctrl/Cmd+Enter submit shortcut", () => {
  test("Ctrl+Enter with a non-empty draft dispatches addNote, same as the button", async () => {
    const { dispatcher, writes } = makeWriteCapturingDispatcher();
    const view = renderSectionWith(dispatcher);
    await waitFor(() => view.getByTestId("notes-section-add"));

    const textarea = requireTextarea(view.container);
    fireEvent.change(textarea, { target: { value: "Ctrl+Enter note" } });
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      type: NotesHistoryHandlers.addNote,
      payload: { entityType: "contact", entityId: "contact-1", body: "Ctrl+Enter note" },
    });
  });

  test("Cmd+Enter (metaKey) also dispatches addNote", async () => {
    const { dispatcher, writes } = makeWriteCapturingDispatcher();
    const view = renderSectionWith(dispatcher);
    await waitFor(() => view.getByTestId("notes-section-add"));

    const textarea = requireTextarea(view.container);
    fireEvent.change(textarea, { target: { value: "Cmd+Enter note" } });
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toEqual({
      entityType: "contact",
      entityId: "contact-1",
      body: "Cmd+Enter note",
    });
  });

  test("Ctrl+Enter with an empty draft does nothing", async () => {
    const { dispatcher, writes } = makeWriteCapturingDispatcher();
    const view = renderSectionWith(dispatcher);
    await waitFor(() => view.getByTestId("notes-section-add"));

    const textarea = requireTextarea(view.container);
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });

    // No affirmative signal to await on a no-op — give pending microtasks a
    // tick, then assert nothing landed.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(writes).toHaveLength(0);
  });
});

describe("NotesSection — inside a form with one Save", () => {
  type Registration = {
    readonly dirty: boolean;
    readonly handler: (ctx: ExtensionSubmitContext) => Promise<ExtensionSubmitResult>;
  };

  function renderComposed(dispatcher: Dispatcher): {
    readonly view: ReturnType<typeof render>;
    readonly latest: () => Registration | undefined;
  } {
    let registration: Registration | undefined;
    const registry: ExtensionFormRegistry = {
      upsert: (entry) => {
        registration = entry;
      },
      remove: () => {
        registration = undefined;
      },
    };
    const view = render(
      <TokensProvider value={stubTokens}>
        <LocaleProvider
          resolver={stubResolver}
          fallbackBundles={[defaultTranslations, kumikoDefaultTranslations]}
        >
          <PrimitivesProvider value={defaultPrimitives}>
            <LiveEventsProvider value={stubLiveEvents}>
              <DispatcherProvider dispatcher={dispatcher}>
                <ExtensionFormRegistryProvider value={registry}>
                  <NotesSection entityName="contact" entityId="contact-1" />
                </ExtensionFormRegistryProvider>
              </DispatcherProvider>
            </LiveEventsProvider>
          </PrimitivesProvider>
        </LocaleProvider>
      </TokensProvider>,
    );
    return { view, latest: () => registration };
  }

  test("a typed note marks the form dirty, has no own add button and is written by the form's Save", async () => {
    const { dispatcher, writes } = makeWriteCapturingDispatcher();
    const { view, latest } = renderComposed(dispatcher);
    await waitFor(() => view.getByTestId("notes-section-new"));
    expect(view.queryByTestId("notes-section-add")).toBeNull();

    fireEvent.change(requireTextarea(view.container), { target: { value: "Typed, not added" } });
    await waitFor(() => expect(latest()?.dirty).toBe(true));
    expect(hasUnsavedInput()).toBe(true);

    const saved = await act(() => latest()?.handler({ entityId: "contact-1", saveNow: false }));
    expect(saved).toEqual({ isSuccess: true });
    expect(writes).toEqual([
      {
        type: NotesHistoryHandlers.addNote,
        payload: { entityType: "contact", entityId: "contact-1", body: "Typed, not added" },
      },
    ]);
    expect(hasUnsavedInput()).toBe(false);
  });

  test("an empty draft writes nothing on the form's Save", async () => {
    const { dispatcher, writes } = makeWriteCapturingDispatcher();
    const { view, latest } = renderComposed(dispatcher);
    await waitFor(() => view.getByTestId("notes-section-new"));

    expect(latest()?.dirty).toBe(false);
    const saved = await act(() => latest()?.handler({ entityId: "contact-1", saveNow: false }));
    expect(saved).toEqual({ isSuccess: true });
    expect(writes).toEqual([]);
  });
});
