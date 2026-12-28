import { describe, expect, test } from "bun:test";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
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

  test("erased personal data reads as deleted, never as the marker", async () => {
    await showRelatedList(
      { display: "history", columns: [{ field: "body" }], titleField: "kind", valueField: "body" },
      { rows: [{ id: "1", kind: "call", body: PII_ERASED_SENTINEL }] },
    );
    const feed = screen.getByTestId("related-feed");
    expect(feed.textContent).toContain("Deleted");
    expect(feed.textContent).not.toContain(PII_ERASED_SENTINEL);
  });
});
