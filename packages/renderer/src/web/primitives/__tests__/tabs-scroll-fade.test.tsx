// Mobile tab strip overflow (390px screenshot feedback): more tabs than fit
// gave no visible scroll hint and the active tab could scroll out of view.
// happy-dom doesn't compute real layout, so scrollWidth/clientWidth/
// offsetLeft/offsetWidth are stubbed per test via Object.defineProperty —
// same pattern as the drawer/upload-zone tests for window properties.

import { describe, expect, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import type { ComponentProps } from "react";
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

type TabsProps = Partial<ComponentProps<typeof Tabs>>;

function tabs(props: TabsProps = {}) {
  return <Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" {...props} />;
}

function renderTabs(props: TabsProps = {}) {
  const view = render(tabs(props));
  return { rerender: (next: TabsProps) => view.rerender(tabs(next)) };
}

// ResizeObservers (and, if laidOut, tab widths) are stubbed only while mounting and in `during`.
function renderCaptured(
  props: TabsProps = {},
  options: { laidOut?: boolean; during?: (view: ReturnType<typeof renderTabs>) => void } = {},
) {
  const restoreLayout = options.laidOut ? stubLaidOutTriggers(80) : () => {};
  const callbacks = captureResizeObservers();
  try {
    const view = renderTabs(props);
    options.during?.(view);
    return { ...view, fire: callbacks.fire };
  } finally {
    callbacks.restore();
    restoreLayout();
  }
}

function place(el: HTMLElement, offsetLeft: number, offsetWidth: number): void {
  stubDimension(el, "offsetLeft", offsetLeft);
  stubDimension(el, "offsetWidth", offsetWidth);
}

// A 300px viewport over an 800px strip unless stated otherwise.
function sizedScroller(scrollWidth = 800, scrollLeft = 0): HTMLElement {
  const el = scroller();
  stubDimension(el, "scrollWidth", scrollWidth);
  stubDimension(el, "clientWidth", 300);
  el.scrollLeft = scrollLeft;
  return el;
}

const tab = (id: string) => screen.getByTestId(`tabs-${id}`);
const GLIDE = "transition-[transform,width]";

function expectIndicatorAt(x: number, width: number): void {
  expect(indicatorBar().style.transform).toBe(`translateX(${x}px)`);
  expect(indicatorBar().style.width).toBe(`${width}px`);
}

describe("DefaultTabs mobile overflow scroll hint", () => {
  test("no overflow: no scroll-edge attributes, no mask-image", () => {
    renderTabs();
    const el = sizedScroller(300);
    fireEvent.scroll(el);
    expect(el.getAttribute("data-scroll-start")).toBeNull();
    expect(el.getAttribute("data-scroll-end")).toBeNull();
    expect(el.style.maskImage).toBeFalsy();
  });

  test("overflowing strip scrolled to the start shows only the end fade", () => {
    renderTabs();
    const el = sizedScroller();
    fireEvent.scroll(el);
    expect(el.getAttribute("data-scroll-start")).toBeNull();
    expect(el.getAttribute("data-scroll-end")).toBe("");
    expect(el.style.maskImage).toContain("to left");
  });

  test("overflowing strip scrolled to the middle shows both fades", () => {
    renderTabs({ activeId: "payments" });
    const el = sizedScroller(800, 250);
    // The active tab sits inside [250, 550], so scroll-into-view does not fight scrollLeft.
    place(screen.getByRole("tab", { name: "Payments" }), 260, 90);
    fireEvent.scroll(el);
    expect(el.getAttribute("data-scroll-start")).toBe("");
    expect(el.getAttribute("data-scroll-end")).toBe("");
    expect(el.style.maskImage).toContain("to right");
    expect(el.style.maskImage).toContain("transparent, black");
  });

  test("selecting a tab scrolled out of view moves scrollLeft (not scrollIntoView) to reveal it", () => {
    const { rerender } = renderTabs();
    const el = sizedScroller();
    place(screen.getByRole("tab", { name: "InternalNote" }), 600, 150);

    rerender({ activeId: "internal-note" });

    expect(el.scrollLeft).toBeGreaterThan(0);
    expect(el.scrollLeft).toBe(600 + 150 - 300);
  });

  test("scrolling to the active tab adds the list's inset, since the list is the trigger's offsetParent", () => {
    const { rerender } = renderTabs();
    const el = sizedScroller();
    const list = screen.getByRole("tablist");
    stubDimension(list, "offsetLeft", 24);
    const lastTrigger = screen.getByRole("tab", { name: "InternalNote" });
    Object.defineProperty(lastTrigger, "offsetParent", { configurable: true, value: list });
    place(lastTrigger, 600, 150);

    rerender({ activeId: "internal-note" });

    expect(el.scrollLeft).toBe(24 + 600 + 150 - 300);
  });

  test("the active tab is scrolled back into view when the strip grows, e.g. counts loading", () => {
    const { fire } = renderCaptured({ activeId: "internal-note" });
    const el = sizedScroller(800, 300);
    place(screen.getByRole("tab", { name: "InternalNote" }), 700, 100);

    fire();

    expect(el.scrollLeft).toBe(700 + 100 - 300);
  });

  test("manual scroll away from the active tab is not snapped back while activeId is unchanged", () => {
    // The first tab has offsetLeft 0; the effect once "fixed" the position on every render,
    // including the one the scroll listener's own state update triggers.
    renderTabs();
    const el = sizedScroller(800, 250);
    fireEvent.scroll(el);
    expect(el.scrollLeft).toBe(250);
  });
});

describe("DefaultTabs counts and active state", () => {
  test("shows a count pill per tab and marks only the active tab selected", () => {
    renderTabs({
      items: [
        { id: "items", label: "Items", count: 3 },
        { id: "payments", label: "Payments", count: 0 },
      ],
    });
    expect(screen.getByTestId("tabs-items-count").textContent).toBe("3");
    expect(screen.getByTestId("tabs-payments-count").textContent).toBe("0");
    expect(tab("items").getAttribute("aria-selected")).toBe("true");
    expect(tab("payments").getAttribute("aria-selected")).toBe("false");
  });
});

describe("DefaultTabs focus outline", () => {
  test("the focus outline stays a solid transparent 2px outline that forced-colors mode paints", () => {
    renderTabs();
    for (const trigger of screen.getAllByRole("tab")) {
      const classes = trigger.className.split(/\s+/);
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
    renderTabs({ activeId: "payments" });
    for (const trigger of screen.getAllByRole("tab")) {
      expect(trigger.className).not.toContain("border-b-2");
      expect(trigger.className).not.toContain("data-[state=active]:border-primary");
      expect(trigger.getAttribute("data-state")).toBe(
        trigger.textContent === "Payments" ? "active" : "inactive",
      );
    }
    expect(indicatorBar().className).toContain("bg-primary");
  });

  test("indicator slides to the new active tab; the first placement does not animate", () => {
    const { rerender } = renderCaptured({ appearance: "plain" }, { laidOut: true });
    expect(indicatorBar().className).not.toContain(GLIDE);
    expect(indicatorBar().className).toContain("opacity-100");

    place(screen.getByRole("tab", { name: "Payments" }), 120, 90);
    rerender({ activeId: "payments", appearance: "plain" });

    expectIndicatorAt(120, 90);
    expect(indicatorBar().className).toContain(GLIDE);
  });

  test("pill indicator spans the full trigger width even when the trigger has padding", () => {
    const { fire } = renderCaptured();
    tab("items").style.paddingLeft = "8px";
    tab("items").style.paddingRight = "8px";
    place(tab("items"), 24, 100);
    act(() => fire());
    expectIndicatorAt(24, 100);
  });

  test("a resize with the same active tab repositions the indicator without gliding", () => {
    const { fire } = renderCaptured({}, { laidOut: true });
    place(tab("items"), 30, 120);
    act(() => fire());
    expectIndicatorAt(30, 120);
    expect(indicatorBar().className).not.toContain(GLIDE);
  });

  test("new items of the same length move the indicator to the changed active tab without a resize", () => {
    const { rerender } = renderCaptured({}, { laidOut: true });
    place(tab("items"), 12, 64);
    rerender({ items: ITEMS.map((item) => ({ ...item })) });
    expectIndicatorAt(12, 64);
    expect(indicatorBar().className).not.toContain(GLIDE);
  });

  test("changing the active tab after a valid measurement glides", () => {
    renderCaptured({}, { laidOut: true, during: (v) => v.rerender({ activeId: "details" }) });
    expect(indicatorBar().className).toContain(GLIDE);
  });

  test("a resize after a tab change stops the glide instead of animating the resize", () => {
    const { fire } = renderCaptured(
      {},
      { laidOut: true, during: (v) => v.rerender({ activeId: "details" }) },
    );
    expect(indicatorBar().className).toContain(GLIDE);
    place(tab("details"), 200, 110);
    act(() => fire());
    expectIndicatorAt(200, 110);
    expect(indicatorBar().className).not.toContain(GLIDE);
  });

  test("a strip mounted without layout stays hidden, then appears in place without gliding", () => {
    const { fire } = renderCaptured();
    expect(indicatorBar().className).toContain("opacity-0");

    place(tab("items"), 12, 90);
    act(() => fire());
    expect(indicatorBar().className).toContain("opacity-100");
    expect(indicatorBar().className).not.toContain(GLIDE);
    expectIndicatorAt(12, 90);
  });

  test("indicator is hidden when no item matches the active id", () => {
    renderTabs({ activeId: "missing" });
    expect(indicatorBar().className).toContain("opacity-0");
  });
});

describe("DefaultTabs class contract", () => {
  test("strip scrolls horizontally without a scrollbar and tabs never wrap or shrink", () => {
    renderTabs();
    const el = scroller();
    expect(el.className).toContain("overflow-x-auto");
    expect(el.className).toContain("[scrollbar-width:none]");
    expect(tab("items").className).toContain("shrink-0");
    expect(tab("items").className).toContain("whitespace-nowrap");
  });

  test("pill tabs keep the flush label spacing, a tinted inset focus ring and no font-weight animation", () => {
    renderTabs();
    const classes = tab("items").className.split(/\s+/);
    expect(classes).toContain("px-0");
    expect(classes).not.toContain("px-2");
    expect(classes).toContain("focus-visible:before:ring-ring");
    expect(classes).toContain("focus-visible:before:ring-inset");
    expect(classes).toContain("transition-colors");
    expect(classes).not.toContain("transition-all");
  });

  test("a mouse press hides the keyboard focus ring until the tab loses focus", () => {
    renderTabs();
    const trigger = tab("payments");
    expect(trigger.className).toContain("data-[pointer-focus]:focus-visible:before:ring-0");
    fireEvent.mouseDown(trigger);
    expect(trigger.hasAttribute("data-pointer-focus")).toBe(true);
    fireEvent.blur(trigger);
    expect(trigger.hasAttribute("data-pointer-focus")).toBe(false);
  });

  test("a right or ctrl press does not focus the tab, so it leaves the keyboard ring alone", () => {
    renderTabs();
    const trigger = tab("payments");
    fireEvent.mouseDown(trigger, { button: 2 });
    fireEvent.mouseDown(trigger, { button: 0, ctrlKey: true });
    expect(trigger.hasAttribute("data-pointer-focus")).toBe(false);
  });
});
