// A colleague assigning a tag shows up on an open record without a reload.

import { describe, expect, test } from "bun:test";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { render, waitFor } from "@testing-library/react";
import { createLiveFeed, liveWrapper } from "../../shared/__tests__/live-feed.tsx";
import { TagsQueries } from "../web/constants.ts";
import { defaultTranslations } from "../web/i18n.ts";
import { TagSection } from "../web/tag-section.tsx";

describe("TagSection live", () => {
  test("a tag assigned by someone else appears as a chip", async () => {
    let assigned: readonly string[] = [];
    const feed = createLiveFeed();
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
      wrapper: liveWrapper(feed, dispatcher, defaultTranslations),
    });
    await waitFor(() => view.getByTestId("tags-section"));
    expect(view.queryByTestId("tag-chip")).toBeNull();

    assigned = ["t1"];
    feed.emit("tag-assignment");

    await waitFor(() => expect(view.getByTestId("tag-chip").textContent).toBe("Urgent"));
  });
});
