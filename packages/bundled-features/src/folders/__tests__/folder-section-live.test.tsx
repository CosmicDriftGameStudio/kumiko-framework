// A colleague filing the record into a folder shows up on the open section, picker untouched.

import { describe, expect, test } from "bun:test";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { createLiveFeed, liveWrapper } from "../../shared/__tests__/live-feed.tsx";
import { FoldersQueries } from "../web/constants.ts";
import { FolderSection } from "../web/folder-section.tsx";
import { defaultTranslations } from "../web/i18n.ts";

const folder = (id: string, name: string) => ({ id, name, parentId: null, version: 1 });

describe("FolderSection live", () => {
  test("a foreign assignment appears and an open picker stays open", async () => {
    let folderId: string | null = null;
    const feed = createLiveFeed();
    const dispatcher = createMockDispatcher({
      write: async () => ({ isSuccess: true, data: null }),
      query: async (type: string) => {
        if (type === FoldersQueries.folderList) {
          return {
            isSuccess: true,
            data: { rows: [folder("f1", "Archive")], nextCursor: null },
          };
        }
        if (type === FoldersQueries.assignmentList) {
          return {
            isSuccess: true,
            data: {
              rows: folderId === null ? [] : [{ entityType: "note", entityId: "n1", folderId }],
            },
          };
        }
        return { isSuccess: true, data: null };
      },
      batch: async () => ({ isSuccess: true, results: [] }),
    });
    const view = render(<FolderSection entityName="note" entityId="n1" />, {
      wrapper: liveWrapper(feed, dispatcher, defaultTranslations),
    });
    const trigger = await waitFor(() => view.getByTestId("combobox-folder-section-select"));
    fireEvent.click(trigger);
    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
    expect(trigger.textContent).not.toContain("Archive");

    folderId = "f1";
    feed.emit("folder-assignment");

    await waitFor(() => expect(trigger.textContent).toContain("Archive"));
    expect(view.getByTestId("combobox-folder-section-select")).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });
});
