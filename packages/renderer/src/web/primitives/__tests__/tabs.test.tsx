// happy-dom computes no layout and reports 0 for every dimension, so tests that need one
// stub scrollWidth/clientWidth/offsetLeft/offsetWidth themselves.

import { afterEach, describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { act, fireEvent, render, screen } from "../../__tests__/test-utils.tsx";
import { DefaultTabs as Tabs } from "../tabs.tsx";

type TabsProps = Partial<ComponentProps<typeof Tabs>>;

const ITEMS = [
  { id: "items", label: "Items" },
  { id: "payments", label: "Payments" },
  { id: "details", label: "Details" },
  { id: "internal-note", label: "InternalNote" },
];

const tabs = (props: TabsProps = {}) => (
  <Tabs items={ITEMS} activeId="items" onSelect={() => {}} testId="tabs" {...props} />
);

/** Returns a function that re-renders the strip with other props. */
function mountTabs(props: TabsProps = {}) {
  const view = render(tabs(props));
  return (next: TabsProps) => view.rerender(tabs(next));
}

const tab = (id: string) => screen.getByTestId(`tabs-${id}`);
const tokensOf = (element: HTMLElement) => element.className.split(/\s+/);

function scroller(): HTMLElement {
  const element = screen.getByRole("tablist").parentElement;
  if (element === null) throw new Error("scroller not found");
  return element;
}

type Dimension = "scrollWidth" | "clientWidth" | "offsetLeft" | "offsetWidth";

const stubDimension = (element: HTMLElement, dimension: Dimension, value: number) =>
  Object.defineProperty(element, dimension, { configurable: true, value });

function place(element: HTMLElement, offsetLeft: number, offsetWidth: number): void {
  stubDimension(element, "offsetLeft", offsetLeft);
  stubDimension(element, "offsetWidth", offsetWidth);
}

/** A 300px viewport over the strip. */
function sizedScroller(scrollWidth = 800, scrollLeft = 0): HTMLElement {
  const element = scroller();
  stubDimension(element, "scrollWidth", scrollWidth);
  stubDimension(element, "clientWidth", 300);
  element.scrollLeft = scrollLeft;
  return element;
}

const realResizeObserver = globalThis.ResizeObserver;
const realOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");

afterEach(() => {
  globalThis.ResizeObserver = realResizeObserver;
  if (realOffsetWidth === undefined) Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
  else Object.defineProperty(HTMLElement.prototype, "offsetWidth", realOffsetWidth);
});

/** Replaces ResizeObserver until the test ends; the returned function reports a resize to all. */
function captureResizeObservers(): () => void {
  const callbacks: (() => void)[] = [];
  globalThis.ResizeObserver = class implements ResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      callbacks.push(() => callback([], this));
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  return () => {
    for (const callback of callbacks) callback();
  };
}

describe("scrolling an overflowing strip", () => {
  test("no overflow: no scroll-edge attributes, no mask-image", () => {
    mountTabs();
    const strip = sizedScroller(300);
    fireEvent.scroll(strip);
    expect(strip.getAttribute("data-scroll-start")).toBeNull();
    expect(strip.getAttribute("data-scroll-end")).toBeNull();
    expect(strip.style.maskImage).toBeFalsy();
  });

  test("scrolled to the start shows only the end fade", () => {
    mountTabs();
    const strip = sizedScroller();
    fireEvent.scroll(strip);
    expect(strip.getAttribute("data-scroll-start")).toBeNull();
    expect(strip.getAttribute("data-scroll-end")).toBe("");
    expect(strip.style.maskImage).toContain("to left");
  });

  test("scrolled to the middle shows both fades", () => {
    mountTabs({ activeId: "payments" });
    const strip = sizedScroller(800, 250);
    // The active tab sits inside [250, 550], so scroll-into-view does not fight scrollLeft.
    place(tab("payments"), 260, 90);
    fireEvent.scroll(strip);
    expect(strip.getAttribute("data-scroll-start")).toBe("");
    expect(strip.getAttribute("data-scroll-end")).toBe("");
    expect(strip.style.maskImage).toContain("to right");
    expect(strip.style.maskImage).toContain("transparent, black");
  });

  test("selecting a tab out of view moves scrollLeft (not scrollIntoView) to reveal it", () => {
    const rerender = mountTabs();
    const strip = sizedScroller();
    place(tab("internal-note"), 600, 150);
    rerender({ activeId: "internal-note" });
    expect(strip.scrollLeft).toBe(600 + 150 - 300);
  });

  test("the list's inset counts too, since the list is the trigger's offsetParent", () => {
    const rerender = mountTabs();
    const strip = sizedScroller();
    const list = screen.getByRole("tablist");
    stubDimension(list, "offsetLeft", 24);
    Object.defineProperty(tab("internal-note"), "offsetParent", {
      configurable: true,
      value: list,
    });
    place(tab("internal-note"), 600, 150);
    rerender({ activeId: "internal-note" });
    expect(strip.scrollLeft).toBe(24 + 600 + 150 - 300);
  });

  test("the active tab comes back into view when the strip grows, e.g. counts loading", () => {
    const resize = captureResizeObservers();
    mountTabs({ activeId: "internal-note" });
    const strip = sizedScroller(800, 300);
    place(tab("internal-note"), 700, 100);
    act(resize);
    expect(strip.scrollLeft).toBe(700 + 100 - 300);
  });

  test("a manual scroll away from the active tab is not snapped back", () => {
    // The first tab has offsetLeft 0; the effect once "fixed" the position on every render,
    // including the one the scroll listener's own state update triggers.
    mountTabs();
    const strip = sizedScroller(800, 250);
    fireEvent.scroll(strip);
    expect(strip.scrollLeft).toBe(250);
  });

  test("the strip scrolls without a scrollbar and tabs never wrap or shrink", () => {
    mountTabs();
    expect(scroller().className).toContain("overflow-x-auto");
    expect(scroller().className).toContain("[scrollbar-width:none]");
    expect(tab("items").className).toContain("shrink-0");
    expect(tab("items").className).toContain("whitespace-nowrap");
  });
});

describe("sliding underline", () => {
  const GLIDE = "transition-[transform,width]";

  // The only span directly inside the tablist; aria-hidden decoration.
  function indicator(): HTMLElement {
    const bar = screen
      .getByRole("tablist")
      .querySelector<HTMLElement>(':scope > span[aria-hidden="true"]');
    if (bar === null) throw new Error("indicator not found");
    return bar;
  }

  const indicatorBox = () => {
    const { transform, width } = indicator().style;
    return { transform, width };
  };

  /** Every tab is 80px wide: a tab of width 0 counts as "not laid out". */
  function mountLaidOut(props: TabsProps = {}) {
    stubDimension(HTMLElement.prototype, "offsetWidth", 80);
    const resize = captureResizeObservers();
    return { resize, rerender: mountTabs(props) };
  }

  test.each([
    ["items", "inactive"],
    ["payments", "active"],
    ["details", "inactive"],
    ["internal-note", "inactive"],
  ])("tab %s (%s) has no border underline of its own", (id, state) => {
    mountTabs({ activeId: "payments" });
    expect(tab(id).className).not.toContain("border-b-2");
    expect(tab(id).className).not.toContain("data-[state=active]:border-primary");
    expect(tab(id).getAttribute("data-state")).toBe(state);
    expect(indicator().className).toContain("bg-primary");
  });

  test("slides to the new active tab; the first placement does not animate", () => {
    const { rerender } = mountLaidOut({ appearance: "plain" });
    expect(indicator().className).not.toContain(GLIDE);
    expect(indicator().className).toContain("opacity-100");

    place(tab("payments"), 120, 90);
    rerender({ activeId: "payments", appearance: "plain" });
    expect(indicatorBox()).toEqual({ transform: "translateX(120px)", width: "90px" });
    expect(indicator().className).toContain(GLIDE);
  });

  test("a pill indicator spans the full trigger width even when the trigger has padding", () => {
    const resize = captureResizeObservers();
    mountTabs();
    tab("items").style.paddingLeft = "8px";
    tab("items").style.paddingRight = "8px";
    place(tab("items"), 24, 100);
    act(resize);
    expect(indicatorBox()).toEqual({ transform: "translateX(24px)", width: "100px" });
  });

  test("a resize with the same active tab repositions without gliding", () => {
    const { resize } = mountLaidOut();
    place(tab("items"), 30, 120);
    act(resize);
    expect(indicatorBox()).toEqual({ transform: "translateX(30px)", width: "120px" });
    expect(indicator().className).not.toContain(GLIDE);
  });

  test("new items of the same length reposition without a resize and without gliding", () => {
    const { rerender } = mountLaidOut();
    place(tab("items"), 12, 64);
    rerender({ items: ITEMS.map((item) => ({ ...item })) });
    expect(indicatorBox()).toEqual({ transform: "translateX(12px)", width: "64px" });
    expect(indicator().className).not.toContain(GLIDE);
  });

  test("a resize after a tab change stops the glide instead of animating the resize", () => {
    const { resize, rerender } = mountLaidOut();
    rerender({ activeId: "details" });
    expect(indicator().className).toContain(GLIDE);
    place(tab("details"), 200, 110);
    act(resize);
    expect(indicatorBox()).toEqual({ transform: "translateX(200px)", width: "110px" });
    expect(indicator().className).not.toContain(GLIDE);
  });

  test("a strip mounted without layout stays hidden, then appears in place without gliding", () => {
    const resize = captureResizeObservers();
    mountTabs();
    expect(indicator().className).toContain("opacity-0");

    place(tab("items"), 12, 90);
    act(resize);
    expect(indicator().className).toContain("opacity-100");
    expect(indicator().className).not.toContain(GLIDE);
    expect(indicatorBox()).toEqual({ transform: "translateX(12px)", width: "90px" });
  });

  test("is hidden when no item matches the active id", () => {
    mountTabs({ activeId: "missing" });
    expect(indicator().className).toContain("opacity-0");
  });
});

describe("focus ring", () => {
  test.each(["items", "payments", "details", "internal-note"])(
    "tab %s keeps a solid transparent 2px outline that forced-colors mode paints",
    (id) => {
      mountTabs();
      const tokens = tokensOf(tab(id));
      expect(tokens).toContain("focus-visible:outline-2");
      expect(tokens).toContain("focus-visible:outline-solid");
      expect(tokens).toContain("focus-visible:outline-transparent");
      expect(tokens).not.toContain("focus-visible:outline-1");
      expect(tokens).not.toContain("focus-visible:outline-hidden");
      expect(tokens).not.toContain("focus-visible:outline-ring");
    },
  );

  test("a mouse press hides the keyboard focus ring until the tab loses focus", () => {
    mountTabs();
    const trigger = tab("payments");
    expect(trigger.className).toContain("data-[pointer-focus]:focus-visible:before:ring-0");
    fireEvent.mouseDown(trigger);
    expect(trigger.hasAttribute("data-pointer-focus")).toBe(true);
    fireEvent.blur(trigger);
    expect(trigger.hasAttribute("data-pointer-focus")).toBe(false);
  });

  test("a right or ctrl press does not focus the tab, so it leaves the ring alone", () => {
    mountTabs();
    const trigger = tab("payments");
    fireEvent.mouseDown(trigger, { button: 2 });
    fireEvent.mouseDown(trigger, { button: 0, ctrlKey: true });
    expect(trigger.hasAttribute("data-pointer-focus")).toBe(false);
  });
});

describe("appearance", () => {
  const mail = { id: "mail", label: "Mail", icon: <svg data-testid="mail-icon" /> };
  const contract = { id: "contract", label: "Vertrag.pdf", detail: "4 Seiten", count: 2 };

  function mountDocuments(appearance?: TabsProps["appearance"]) {
    mountTabs({ items: [mail, contract], activeId: "mail", appearance });
    return {
      count: screen.getByTestId("tabs-contract-count"),
      list: screen.getByRole("tablist"),
    };
  }

  test("counts, also 0, show per tab and only the active tab is selected", () => {
    const items = [
      { id: "items", label: "Items", count: 3 },
      { id: "payments", label: "Payments", count: 0 },
    ];
    mountTabs({ items });
    expect(screen.getByTestId("tabs-items-count").textContent).toBe("3");
    expect(screen.getByTestId("tabs-payments-count").textContent).toBe("0");
    expect(tab("items").getAttribute("aria-selected")).toBe("true");
    expect(tab("payments").getAttribute("aria-selected")).toBe("false");
  });

  test("the icon renders before the label, the detail after it", () => {
    mountDocuments();
    expect(tab("mail").firstElementChild?.contains(screen.getByTestId("mail-icon"))).toBe(true);
    expect(screen.getByTestId("tabs-contract-detail").textContent).toBe("4 Seiten");
    expect(tab("contract").textContent).toBe("Vertrag.pdf4 Seiten2");
    expect(screen.queryByTestId("tabs-mail-detail")).toBeNull();
  });

  test("pill (default): count badge, 44px strip, flush labels, no font-weight animation", () => {
    const { count, list } = mountDocuments();
    expect(count.className).toContain("rounded-full");
    expect(list.className).toContain("h-11");
    const tokens = tokensOf(tab("mail"));
    expect(tokens).toContain("px-0");
    expect(tokens).not.toContain("px-2");
    expect(tokens).toContain("focus-visible:before:ring-ring");
    expect(tokens).toContain("focus-visible:before:ring-inset");
    expect(tokens).toContain("transition-colors");
    expect(tokens).not.toContain("transition-all");
  });

  test("plain: muted number, 40px strip, padded tabs flush with the content", () => {
    const { count, list } = mountDocuments("plain");
    expect(count.textContent).toBe("2");
    expect(count.className).toContain("text-muted-foreground");
    expect(count.className).not.toContain("rounded-full");
    expect(count.className).not.toContain("bg-");
    expect(count.className).not.toContain("ml-1.5");
    expect(list.className).toContain("h-10");
    expect(list.className).toContain("gap-1");
    expect(list.parentElement?.className).toContain("px-0");
    expect(tab("mail").className).toContain("px-2.5");
  });

  test("filter: 40px strip inset without gaps between the tabs", () => {
    const { count, list } = mountDocuments("filter");
    expect(count.className).not.toContain("rounded-full");
    expect(list.className).toContain("h-10");
    expect(list.className).toContain("gap-0");
    expect(list.parentElement?.className).toContain("px-1.5");
    expect(tab("mail").className).toContain("px-2.5");
  });
});
