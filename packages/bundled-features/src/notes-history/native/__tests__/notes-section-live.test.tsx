// The native entry has no input: it only shows notes, so a colleague's note has to appear by itself.

import { describe, expect, test } from "bun:test";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { render, waitFor } from "@testing-library/react";
import { createLiveFeed, liveWrapper } from "../../../shared/__tests__/live-feed.tsx";
import { NotesHistoryQueries } from "../../web/constants.ts";
import { defaultTranslations, NativeNotesSection } from "../index.ts";

const note = (id: string, body: string, authorName: string) => ({
  id,
  entityType: "flat",
  entityId: "flat-1",
  authorId: "u1",
  authorName,
  body,
  insertedAt: "2026-08-21T12:28:41.580Z",
});

describe("native notes section live", () => {
  test("a foreign note appears with its author", async () => {
    let rows = [note("n1", "Viewing booked.", "Robin Hale")];
    const feed = createLiveFeed();
    const dispatcher = createMockDispatcher({
      query: async (type: string) =>
        type === NotesHistoryQueries.noteList
          ? { isSuccess: true, data: { rows } }
          : { isSuccess: true, data: null },
      write: async () => ({ isSuccess: true, data: {} }),
      batch: async () => ({ isSuccess: true, results: [] }),
    });
    const view = render(<NativeNotesSection entityName="flat" entityId="flat-1" />, {
      wrapper: liveWrapper(feed, dispatcher, defaultTranslations),
    });
    await waitFor(() => view.getByTestId("notes-section-row-n1"));

    rows = [note("n2", "Key handed over.", "Jamie Vance"), ...rows];
    feed.emit("note-entry");

    await waitFor(() => view.getByTestId("notes-section-row-n2"));
    expect(view.getByTestId("notes-section-meta-n2").textContent).toContain("Jamie Vance");
  });
});
