// A colleague's note arriving by live signal must not disturb a note being typed.

import { describe, expect, test } from "bun:test";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { createLiveFeed, liveWrapper } from "../../shared/__tests__/live-feed.tsx";
import { NotesHistoryQueries } from "../web/constants.ts";
import { defaultTranslations } from "../web/i18n.ts";
import { NotesSection } from "../web/notes-section.tsx";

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
    const feed = createLiveFeed();
    const dispatcher = createMockDispatcher({
      write: async () => ({ isSuccess: true, data: null }),
      query: async (type: string) =>
        type === NotesHistoryQueries.noteList
          ? { isSuccess: true, data: { rows } }
          : { isSuccess: true, data: null },
      batch: async () => ({ isSuccess: true, results: [] }),
    });
    const view = render(<NotesSection entityName="contact" entityId="contact-1" />, {
      wrapper: liveWrapper(feed, dispatcher, defaultTranslations),
    });
    await waitFor(() => view.getByTestId("notes-section-row-note-1"));

    const textarea = view.container.querySelector("textarea");
    if (textarea === null) throw new Error("no textarea rendered");
    textarea.focus();
    fireEvent.change(textarea, { target: { value: "half typed" } });
    textarea.setSelectionRange(4, 4);

    rows = [noteRow("note-2", "Colleague note", "Alex Roe"), ...rows];
    feed.emit("note-entry");

    await waitFor(() => view.getByTestId("notes-section-row-note-2"));
    expect(view.getByTestId("notes-section-meta-note-2").textContent).toContain("Alex Roe");
    const same = view.container.querySelector("textarea");
    expect(same).toBe(textarea);
    expect(same?.value).toBe("half typed");
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionStart).toBe(4);
  });

  test("a failed live refetch says so and keeps the shown notes and the draft", async () => {
    let failing = false;
    const feed = createLiveFeed();
    const dispatcher = createMockDispatcher({
      write: async () => ({ isSuccess: true, data: null }),
      query: async () =>
        failing
          ? {
              isSuccess: false,
              error: {
                code: "internal_error",
                httpStatus: 500,
                i18nKey: "errors.internal",
                message: "down",
              },
            }
          : {
              isSuccess: true,
              data: { rows: [noteRow("note-1", "First note", "Jamie Vance")] },
            },
      batch: async () => ({ isSuccess: true, results: [] }),
    });
    const view = render(<NotesSection entityName="contact" entityId="contact-1" />, {
      wrapper: liveWrapper(feed, dispatcher, defaultTranslations),
    });
    await waitFor(() => view.getByTestId("notes-section-row-note-1"));
    const textarea = view.container.querySelector("textarea");
    if (textarea === null) throw new Error("no textarea rendered");
    fireEvent.change(textarea, { target: { value: "half typed" } });

    failing = true;
    feed.emit("note-entry");

    await waitFor(() => view.getByTestId("notes-section-refetch-error"));
    expect(view.getByTestId("notes-section-body-note-1").textContent).toBe("First note");
    expect(view.container.querySelector("textarea")?.value).toBe("half typed");
  });
});
