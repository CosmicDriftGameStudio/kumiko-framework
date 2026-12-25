import { describe, expect, test } from "bun:test";
import { fillClasses } from "../layout/fill-classes.ts";
import { DefaultDisclosure, DefaultHistoryList } from "../primitives/record-detail.tsx";
import { StickyActionBar } from "../primitives/sticky-action-bar.tsx";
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

  test("blank lines are left out of the folded text only", () => {
    const text = "Subject\n\nGreeting,\n\nFirst line\nSecond line";
    render(
      <DefaultHistoryList
        moreLabel="Show more"
        lessLabel="Show less"
        items={[{ id: "1", title: "Mail", text }]}
      />,
    );
    const body = (): string | null | undefined =>
      screen.getByText("Greeting,", { exact: false }).textContent;
    expect(body()).toBe("Subject\nGreeting,\nFirst line\nSecond line");
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(body()).toBe(text);
  });
});

describe("fixed footer on a phone", () => {
  test("stands on top of the bottom navigation instead of behind it", () => {
    render(
      <StickyActionBar testId="footer">
        <button type="button">Save</button>
      </StickyActionBar>,
    );
    expect(screen.getByTestId("footer").className).toContain(
      "max-sm:bottom-(--kumiko-bottom-nav,0px)",
    );
    expect(fillClasses().inset).toContain("[--kumiko-bottom-nav:");
  });
});

describe("disclosure", () => {
  test("starts closed, and its actions join the title only while open", () => {
    render(
      <DefaultDisclosure title="All details" actions={<button type="button">Change</button>}>
        content
      </DefaultDisclosure>,
    );
    const title = screen.getByRole("button", { name: "All details" });
    expect(title.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    fireEvent.click(title);
    const change = screen.getByRole("button", { name: "Change" });
    expect(title.parentElement?.contains(change)).toBe(true);
  });
});
