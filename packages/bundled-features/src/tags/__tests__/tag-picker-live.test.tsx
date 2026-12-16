// A colleague's tag changes reach an open picker without closing it or losing the chosen state.

import { describe, expect, test } from "bun:test";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { createLiveFeed, liveWrapper } from "../../shared/__tests__/live-feed.tsx";
import { TagsQueries } from "../web/constants.ts";
import { defaultTranslations } from "../web/i18n.ts";
import { TagSection } from "../web/tag-section.tsx";

describe("TagSection picker live", () => {
  test("the picker stays open, keeps the chosen tag and lists a tag created by someone else", async () => {
    let tags = [{ id: "t1", name: "Urgent", color: null }];
    const feed = createLiveFeed();
    const dispatcher = createMockDispatcher({
      write: async () => ({ isSuccess: true, data: null }),
      query: async (type: string) => {
        if (type === TagsQueries.tagList) return { isSuccess: true, data: { rows: tags } };
        if (type === TagsQueries.assignmentList) return { isSuccess: true, data: { rows: [] } };
        return { isSuccess: true, data: null };
      },
      batch: async () => ({ isSuccess: true, results: [] }),
    });
    const view = render(<TagSection entityName="note" entityId="n1" />, {
      wrapper: liveWrapper(feed, dispatcher, defaultTranslations),
    });
    fireEvent.click(await waitFor(() => view.getByTestId("tags-section-edit")));
    fireEvent.click(await waitFor(() => view.getByTestId("tag-manager-toggle-t1")));
    expect(view.getByTestId("tag-manager-toggle-t1").textContent).toBe("✓");

    tags = [...tags, { id: "t2", name: "Later", color: null }];
    feed.emit("tag");

    await waitFor(() => view.getByTestId("tag-manager-row-t2"));
    expect(view.getByTestId("tag-picker-dialog")).toBeTruthy();
    expect(view.getByTestId("tag-manager-toggle-t1").textContent).toBe("✓");
  });
});
