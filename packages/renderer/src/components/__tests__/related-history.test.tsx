import { describe, expect, test } from "bun:test";
import { screen } from "@testing-library/react";
import { showRelatedList } from "./_related-list-stage.tsx";

describe("related list as history", () => {
  test("shows kind, the text field chosen per kind, and no table", async () => {
    await showRelatedList(
      {
        display: "history",
        columns: [{ field: "kind" }, { field: "body" }, { field: "subject" }],
        titleField: "kind",
        valueField: "body",
        textFieldByValue: { mail: "subject" },
      },
      {
        rows: [
          { id: "1", kind: "call", body: "Talked about the roof", subject: "" },
          { id: "2", kind: "mail", body: "long body", subject: "Your offer" },
        ],
      },
    );
    const feed = screen.getByTestId("related-history");
    expect(feed.textContent).toContain("Talked about the roof");
    expect(feed.textContent).toContain("Your offer");
    expect(feed.textContent).not.toContain("long body");
    expect(screen.queryByRole("table")).toBeNull();
  });
});
