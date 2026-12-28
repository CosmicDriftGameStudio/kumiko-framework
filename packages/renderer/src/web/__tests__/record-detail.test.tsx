import { describe, expect, test } from "bun:test";
import { fillClasses } from "../layout/fill-classes.ts";
import { DefaultDisclosure, DefaultHistoryList } from "../primitives/record-detail.tsx";
import { StickyActionBar } from "../primitives/sticky-action-bar.tsx";
import { stubsRestoredAfterEach } from "../widgets/__tests__/_widget-stage.tsx";
import { cleanup, fireEvent, render, screen } from "./test-utils.tsx";

describe("history list", () => {
  const stubProperty = stubsRestoredAfterEach();
  const mountText = (text: string, scrollHeight: number, icon?: "mail") => {
    stubProperty(HTMLElement.prototype, "clientHeight", { get: () => 120 });
    stubProperty(HTMLElement.prototype, "scrollHeight", { get: () => scrollHeight });
    render(
      <DefaultHistoryList
        moreLabel="Show more"
        lessLabel="Show less"
        items={[{ id: "1", title: "Mail", text, ...(icon !== undefined && { icon }) }]}
      />,
    );
  };

  test("a text cut off by its box unfolds behind a toggle", () => {
    mountText("short on a phone", 200);
    const toggle = screen.getByRole("button", { name: "Show more" });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toBe("Show less");
  });

  test("a long text that fits its box has no toggle and keeps its blank lines", () => {
    const text = `Greeting,\n\n${"word ".repeat(100)}`;
    mountText(text, 120);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Greeting,", { exact: false }).textContent).toBe(text);
  });

  test("the text starts at the edge unless an entry has an icon", () => {
    mountText("plain", 120);
    expect(screen.getByRole("listitem").childElementCount).toBe(1);
    cleanup();
    mountText("with icon", 120, "mail");
    expect(screen.getByRole("listitem").childElementCount).toBe(2);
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
