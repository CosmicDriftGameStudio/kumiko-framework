import { describe, expect, test } from "bun:test";
import { screen } from "@testing-library/react";
import { showRelatedList } from "./_related-list-stage.tsx";

describe("related list as history", () => {
  test("shows kind and text, and no table", async () => {
    await showRelatedList(
      {
        display: "history",
        columns: [{ field: "kind" }, { field: "body" }],
        titleField: "kind",
        valueField: "body",
      },
      {
        rows: [
          { id: "1", kind: "call", body: "Talked about the roof" },
          { id: "2", kind: "mail", body: "Your offer" },
        ],
      },
    );
    const feed = screen.getByTestId("related-feed");
    expect(feed.textContent).toContain("Talked about the roof");
    expect(feed.textContent).toContain("Your offer");
    expect(screen.queryByRole("table")).toBeNull();
  });
});
