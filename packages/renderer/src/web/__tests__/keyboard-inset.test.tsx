// iOS Safari ignores interactive-widget=resizes-content, so fixed bottom bars follow
// window.visualViewport instead.
import { afterEach, expect, test } from "bun:test";
import { StickyActionBar } from "../primitives/sticky-action-bar.tsx";
import { Button, Form } from "./_primitives-helpers.tsx";
import {
  act,
  render,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
} from "./test-utils.tsx";

class FakeVisualViewport extends EventTarget {
  height = window.innerHeight;
  offsetTop = 0;

  /** The keyboard takes this many pixels, the page is scrolled by offsetTop under it. */
  takeAway(keyboardPx: number, offsetTop = 0, event = "resize"): void {
    this.height = window.innerHeight - keyboardPx;
    this.offsetTop = offsetTop;
    this.dispatchEvent(new Event(event));
  }
}

const original = Object.getOwnPropertyDescriptor(window, "visualViewport");
const setVisualViewport = (descriptor: PropertyDescriptor) =>
  Object.defineProperty(window, "visualViewport", { configurable: true, ...descriptor });

function openKeyboard(keyboardPx: number): FakeVisualViewport {
  const viewport = new FakeVisualViewport();
  viewport.takeAway(keyboardPx);
  setVisualViewport({ value: viewport });
  return viewport;
}

restoreViewportWidthAfterEach();
afterEach(() => {
  Reflect.deleteProperty(window, "visualViewport");
  if (original !== undefined) setVisualViewport(original);
});

function showBar(): HTMLElement {
  render(<StickyActionBar testId="bar">Save</StickyActionBar>);
  return screen.getByTestId("bar");
}

test("a sticky action bar is lifted by the keyboard and follows it", () => {
  const viewport = openKeyboard(300);
  const { style } = showBar();
  expect(style.bottom).toBe("300px");
  act(() => viewport.takeAway(250));
  expect(style.bottom).toBe("250px");
  act(() => viewport.takeAway(250, 50, "scroll"));
  expect(style.bottom).toBe("200px");
  act(() => viewport.takeAway(0));
  expect(style.bottom).toBe("");
});

test("without a visual viewport the bar gets no inline style", () => {
  setVisualViewport({ value: undefined });
  expect(showBar().hasAttribute("style")).toBe(false);
});

test.each([
  [300, "transform: translateY(-300px); position: relative; z-index: 10;"],
  [0, null],
])("a pinned form footer on a phone, keyboard of %ipx: style %p", (keyboardPx, style) => {
  setViewportWidth(390);
  openKeyboard(keyboardPx);
  render(
    <Form onSubmit={() => {}} fillHeight stickyActions actions={<Button>Save</Button>} testId="f">
      body
    </Form>,
  );
  expect(screen.getByTestId("f-actions").getAttribute("style")).toBe(style);
});
