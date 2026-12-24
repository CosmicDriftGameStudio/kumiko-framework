import { describe, expect, test } from "bun:test";
import { DefaultDisclosure, DefaultHistoryList } from "../primitives/record-detail.tsx";
import { fireEvent, render, screen } from "./test-utils.tsx";

describe("history list", () => {
  test("a long text folds behind a toggle, a short one has none", () => {
    render(
      <DefaultHistoryList
        moreLabel="Show more"
        lessLabel="Show less"
        items={[
          { id: "1", title: "Call", text: "one\ntwo", date: "15 December" },
          { id: "2", title: "Mail", text: "line\n".repeat(8) },
        ]}
      />,
    );
    const toggle = screen.getByRole("button", { name: "Show more" });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toBe("Show less");
  });
});

describe("disclosure", () => {
  test("starts closed", () => {
    render(
      <DefaultDisclosure title="All details" testId="d">
        content
      </DefaultDisclosure>,
    );
    expect(screen.getByTestId("d").hasAttribute("open")).toBe(false);
  });
});
