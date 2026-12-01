// Mobile tab strip overflow (390px screenshot feedback): more tabs than fit
// gave no visible scroll hint and the active tab could scroll out of view.
// happy-dom doesn't compute real layout, so scrollWidth/clientWidth/
// offsetLeft/offsetWidth are stubbed per test via Object.defineProperty —
// same pattern as the drawer/upload-zone tests for window properties.

import { describe, expect, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import { render, screen } from "../../__tests__/test-utils.tsx";
import { DefaultTabs as Tabs } from "../tabs.tsx";

const ITEMS = [
  { id: "items", label: "Items" },
  { id: "payments", label: "Payments" },
  { id: "details", label: "Details" },
  { id: "internal-note", label: "InternalNote" },
];

function stubDimension(
  el: HTMLElement,
  prop: "scrollWidth" | "clientWidth" | "offsetLeft" | "offsetWidth",
  value: number,
) {
  Object.defineProperty(el, prop, { configurable: true, value });
}

// happy-dom reports 0 for every layout property; a tab at width 0 counts as "not laid out".
function stubLaidOutTriggers(width: number): () => void {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, value: width });
  return () => {
    if (original !== undefined)
      Object.defineProperty(HTMLElement.prototype, "offsetWidth", original);
    else Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
  };
}

function captureResizeObservers(): { fire: () => void; restore: () => void } {
  const callbacks: (() => void)[] = [];
  const original = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class implements ResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      callbacks.push(() => callback([], this));
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  return {
    fire: () => {
      for (const callback of callbacks) callback();
    },
    restore: () => {
      globalThis.ResizeObserver = original;
    },
  };
}

// The sliding underline is the only span directly inside the tablist; it is aria-hidden decoration.
function indicatorBar(): HTMLElement {
  const el = screen
    .getByRole("tablist")
    .querySelector<HTMLElement>(':scope > span[aria-hidden="true"]');
  if (el === null) throw new Error("indicator not found");
  return el;
}

function scroller(): HTMLElement {
  const tablist = screen.getByRole("tablist");
  const el = tablist.parentElement;
  if (el === null) throw new Error("scroller not found");
  return el;
}

describe("DefaultTabs mobile overflow scroll hint", () => {
  test("no overflow: no scroll-edge attributes, no mask-image", () => {
    render(<Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />);
    const el = scroller();
    stubDimension(el, "scrollWidth", 300);
    stubDimension(el, "clientWidth", 300);
    fireEvent.scroll(el);
    expect(el.getAttribute("data-scroll-start")).toBeNull();
    expect(el.getAttribute("data-scroll-end")).toBeNull();
    expect(el.style.maskImage).toBeFalsy();
  });

  test("overflowing strip scrolled to the start shows only the end fade", () => {
    render(<Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />);
    const el = scroller();
    stubDimension(el, "scrollWidth", 800);
    stubDimension(el, "clientWidth", 300);
    el.scrollLeft = 0;
    fireEvent.scroll(el);
    expect(el.getAttribute("data-scroll-start")).toBeNull();
    expect(el.getAttribute("data-scroll-end")).toBe("");
    expect(el.style.maskImage).toContain("to left");
  });

  test("overflowing strip scrolled to the middle shows both fades", () => {
    // Active tab is stubbed to sit fully inside [250, 550] so the
    // scroll-active-into-view effect doesn't fight the manual scrollLeft
    // below on the re-render its own setState triggers.
    render(<Tabs items={ITEMS} activeId="payments" onSelect={() => {}} testId="tabs" />);
    const el = scroller();
    stubDimension(el, "scrollWidth", 800);
    stubDimension(el, "clientWidth", 300);
    const activeTrigger = screen.getByRole("tab", { name: "Payments" });
    stubDimension(activeTrigger, "offsetLeft", 260);
    stubDimension(activeTrigger, "offsetWidth", 90);
    el.scrollLeft = 250;
    fireEvent.scroll(el);
    expect(el.getAttribute("data-scroll-start")).toBe("");
    expect(el.getAttribute("data-scroll-end")).toBe("");
    expect(el.style.maskImage).toContain("to right");
    expect(el.style.maskImage).toContain("transparent, black");
  });

  test("selecting a tab scrolled out of view moves scrollLeft (not scrollIntoView) to reveal it", () => {
    const { rerender } = render(
      <Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />,
    );
    const el = scroller();
    stubDimension(el, "scrollWidth", 800);
    stubDimension(el, "clientWidth", 300);
    el.scrollLeft = 0;

    const lastTrigger = screen.getByRole("tab", { name: "InternalNote" });
    stubDimension(lastTrigger, "offsetLeft", 600);
    stubDimension(lastTrigger, "offsetWidth", 150);

    rerender(<Tabs items={ITEMS} activeId="internal-note" onSelect={() => {}} testId="tabs" />);

    expect(el.scrollLeft).toBeGreaterThan(0);
    expect(el.scrollLeft).toBe(600 + 150 - 300);
  });

  test("scrolling to the active tab adds the list's inset, since the list is the trigger's offsetParent", () => {
    const { rerender } = render(
      <Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />,
    );
    const el = scroller();
    stubDimension(el, "scrollWidth", 800);
    stubDimension(el, "clientWidth", 300);
    el.scrollLeft = 0;
    const list = screen.getByRole("tablist");
    stubDimension(list, "offsetLeft", 24);
    const lastTrigger = screen.getByRole("tab", { name: "InternalNote" });
    Object.defineProperty(lastTrigger, "offsetParent", { configurable: true, value: list });
    stubDimension(lastTrigger, "offsetLeft", 600);
    stubDimension(lastTrigger, "offsetWidth", 150);

    rerender(<Tabs items={ITEMS} activeId="internal-note" onSelect={() => {}} testId="tabs" />);

    expect(el.scrollLeft).toBe(24 + 600 + 150 - 300);
  });

  test("the active tab is scrolled back into view when the strip grows, e.g. counts loading", () => {
    const callbacks = captureResizeObservers();
    try {
      render(<Tabs items={ITEMS} activeId="internal-note" onSelect={() => {}} testId="tabs" />);
      const el = scroller();
      stubDimension(el, "scrollWidth", 800);
      stubDimension(el, "clientWidth", 300);
      el.scrollLeft = 300;
      const lastTrigger = screen.getByRole("tab", { name: "InternalNote" });
      stubDimension(lastTrigger, "offsetLeft", 700);
      stubDimension(lastTrigger, "offsetWidth", 100);

      callbacks.fire();

      expect(el.scrollLeft).toBe(700 + 100 - 300);
    } finally {
      callbacks.restore();
    }
  });

  test("manual scroll away from the active tab is not snapped back while activeId is unchanged", () => {
    // Active tab is the first item, so its (unstubbed, default) offsetLeft
    // is 0 — scrolling away from it is exactly the case the scroll-to-active
    // effect used to "fix" on every render, including the render the scroll
    // listener's own setScrollStart/End triggers.
    render(<Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />);
    const el = scroller();
    stubDimension(el, "scrollWidth", 800);
    stubDimension(el, "clientWidth", 300);
    el.scrollLeft = 250;
    fireEvent.scroll(el);
    expect(el.scrollLeft).toBe(250);
  });
});

describe("DefaultTabs counts and active state", () => {
  test("shows a count pill per tab and marks only the active tab selected", () => {
    render(
      <Tabs
        items={[
          { id: "items", label: "Items", count: 3 },
          { id: "payments", label: "Payments", count: 0 },
        ]}
        activeId="items"
        onSelect={() => {}}
        testId="tabs"
      />,
    );
    expect(screen.getByTestId("tabs-items-count").textContent).toBe("3");
    expect(screen.getByTestId("tabs-payments-count").textContent).toBe("0");
    expect(screen.getByTestId("tabs-items").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("tabs-payments").getAttribute("aria-selected")).toBe("false");
  });
});

describe("DefaultTabs focus outline", () => {
  test("the focus outline stays a solid transparent 2px outline that forced-colors mode paints", () => {
    render(<Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />);
    for (const tab of screen.getAllByRole("tab")) {
      const classes = tab.className.split(/\s+/);
      expect(classes).toContain("focus-visible:outline-2");
      expect(classes).toContain("focus-visible:outline-solid");
      expect(classes).toContain("focus-visible:outline-transparent");
      expect(classes).not.toContain("focus-visible:outline-1");
      expect(classes).not.toContain("focus-visible:outline-hidden");
      expect(classes).not.toContain("focus-visible:outline-ring");
    }
  });
});

describe("DefaultTabs underline", () => {
  test("no tab carries a border underline, the sliding indicator replaces it", () => {
    render(<Tabs items={ITEMS} activeId="payments" onSelect={() => {}} testId="tabs" />);
    for (const tab of screen.getAllByRole("tab")) {
      expect(tab.className).not.toContain("border-b-2");
      expect(tab.className).not.toContain("data-[state=active]:border-primary");
      expect(tab.getAttribute("data-state")).toBe(
        tab.textContent === "Payments" ? "active" : "inactive",
      );
    }
    expect(indicatorBar().className).toContain("bg-primary");
  });

  test("indicator slides to the new active tab; the first placement does not animate", () => {
    const restoreLayout = stubLaidOutTriggers(80);
    const { rerender } = render(
      <Tabs items={ITEMS} activeId="items" onSelect={() => {}} appearance="plain" testId="tabs" />,
    );
    restoreLayout();
    const indicator = indicatorBar();
    expect(indicator.className).not.toContain("transition-[transform,width]");
    expect(indicator.className).toContain("opacity-100");

    const target = screen.getByRole("tab", { name: "Payments" });
    stubDimension(target, "offsetLeft", 120);
    stubDimension(target, "offsetWidth", 90);
    rerender(
      <Tabs
        items={ITEMS}
        activeId="payments"
        onSelect={() => {}}
        appearance="plain"
        testId="tabs"
      />,
    );

    const moved = indicatorBar();
    expect(moved.style.transform).toBe("translateX(120px)");
    expect(moved.style.width).toBe("90px");
    expect(moved.className).toContain("transition-[transform,width]");
  });

  test("pill indicator spans the full trigger width even when the trigger has padding", () => {
    const callbacks = captureResizeObservers();
    try {
      render(<Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />);
    } finally {
      callbacks.restore();
    }
    const trigger = screen.getByTestId("tabs-items");
    trigger.style.paddingLeft = "8px";
    trigger.style.paddingRight = "8px";
    stubDimension(trigger, "offsetLeft", 24);
    stubDimension(trigger, "offsetWidth", 100);
    act(() => callbacks.fire());
    const indicator = indicatorBar();
    expect(indicator.style.transform).toBe("translateX(24px)");
    expect(indicator.style.width).toBe("100px");
  });

  test("a resize with the same active tab repositions the indicator without gliding", () => {
    const restoreLayout = stubLaidOutTriggers(80);
    const callbacks = captureResizeObservers();
    try {
      render(<Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />);
    } finally {
      callbacks.restore();
      restoreLayout();
    }
    const trigger = screen.getByTestId("tabs-items");
    stubDimension(trigger, "offsetLeft", 30);
    stubDimension(trigger, "offsetWidth", 120);
    act(() => callbacks.fire());
    const indicator = indicatorBar();
    expect(indicator.style.transform).toBe("translateX(30px)");
    expect(indicator.style.width).toBe("120px");
    expect(indicator.className).not.toContain("transition-[transform,width]");
  });

  test("new items of the same length move the indicator to the changed active tab without a resize", () => {
    const restoreLayout = stubLaidOutTriggers(80);
    const callbacks = captureResizeObservers();
    let rerender: ReturnType<typeof render>["rerender"];
    try {
      ({ rerender } = render(
        <Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />,
      ));
    } finally {
      callbacks.restore();
      restoreLayout();
    }
    const trigger = screen.getByTestId("tabs-items");
    stubDimension(trigger, "offsetLeft", 12);
    stubDimension(trigger, "offsetWidth", 64);
    rerender(
      <Tabs
        items={ITEMS.map((item) => ({ ...item }))}
        activeId="items"
        onSelect={() => {}}
        testId="tabs"
      />,
    );
    const indicator = indicatorBar();
    expect(indicator.style.transform).toBe("translateX(12px)");
    expect(indicator.style.width).toBe("64px");
    expect(indicator.className).not.toContain("transition-[transform,width]");
  });

  test("changing the active tab after a valid measurement glides", () => {
    const restoreLayout = stubLaidOutTriggers(80);
    const { rerender } = render(
      <Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />,
    );
    rerender(<Tabs items={ITEMS} activeId="details" onSelect={() => {}} testId="tabs" />);
    restoreLayout();
    expect(indicatorBar().className).toContain("transition-[transform,width]");
  });

  test("a resize after a tab change stops the glide instead of animating the resize", () => {
    const restoreLayout = stubLaidOutTriggers(80);
    const callbacks = captureResizeObservers();
    try {
      const { rerender } = render(
        <Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />,
      );
      rerender(<Tabs items={ITEMS} activeId="details" onSelect={() => {}} testId="tabs" />);
    } finally {
      callbacks.restore();
      restoreLayout();
    }
    expect(indicatorBar().className).toContain("transition-[transform,width]");
    const trigger = screen.getByTestId("tabs-details");
    stubDimension(trigger, "offsetLeft", 200);
    stubDimension(trigger, "offsetWidth", 110);
    act(() => callbacks.fire());
    const indicator = indicatorBar();
    expect(indicator.style.transform).toBe("translateX(200px)");
    expect(indicator.className).not.toContain("transition-[transform,width]");
  });

  test("a strip mounted without layout stays hidden, then appears in place without gliding", () => {
    const callbacks = captureResizeObservers();
    try {
      render(<Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />);
    } finally {
      callbacks.restore();
    }
    expect(indicatorBar().className).toContain("opacity-0");

    const trigger = screen.getByTestId("tabs-items");
    stubDimension(trigger, "offsetLeft", 12);
    stubDimension(trigger, "offsetWidth", 90);
    act(() => callbacks.fire());
    const indicator = indicatorBar();
    expect(indicator.className).toContain("opacity-100");
    expect(indicator.className).not.toContain("transition-[transform,width]");
    expect(indicator.style.transform).toBe("translateX(12px)");
  });

  test("indicator is hidden when no item matches the active id", () => {
    render(<Tabs items={ITEMS} activeId="missing" onSelect={() => {}} testId="tabs" />);
    expect(indicatorBar().className).toContain("opacity-0");
  });
});

describe("DefaultTabs class contract", () => {
  test("strip scrolls horizontally without a scrollbar and tabs never wrap or shrink", () => {
    render(<Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />);
    const el = scroller();
    expect(el.className).toContain("overflow-x-auto");
    expect(el.className).toContain("[scrollbar-width:none]");
    const tab = screen.getByTestId("tabs-items");
    expect(tab.className).toContain("shrink-0");
    expect(tab.className).toContain("whitespace-nowrap");
  });

  test("pill tabs keep the flush label spacing, a tinted inset focus ring and no font-weight animation", () => {
    render(<Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />);
    const classes = screen.getByTestId("tabs-items").className.split(/\s+/);
    expect(classes).toContain("px-0");
    expect(classes).not.toContain("px-2");
    expect(classes).toContain("focus-visible:before:ring-ring");
    expect(classes).toContain("focus-visible:before:ring-inset");
    expect(classes).toContain("transition-colors");
    expect(classes).not.toContain("transition-all");
  });

  test("a mouse press hides the keyboard focus ring until the tab loses focus", () => {
    render(<Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />);
    const tab = screen.getByTestId("tabs-payments");
    expect(tab.className).toContain("data-[pointer-focus]:focus-visible:before:ring-0");
    fireEvent.mouseDown(tab);
    expect(tab.hasAttribute("data-pointer-focus")).toBe(true);
    fireEvent.blur(tab);
    expect(tab.hasAttribute("data-pointer-focus")).toBe(false);
  });

  test("a right or ctrl press does not focus the tab, so it leaves the keyboard ring alone", () => {
    render(<Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" />);
    const tab = screen.getByTestId("tabs-payments");
    fireEvent.mouseDown(tab, { button: 2 });
    fireEvent.mouseDown(tab, { button: 0, ctrlKey: true });
    expect(tab.hasAttribute("data-pointer-focus")).toBe(false);
  });
});
