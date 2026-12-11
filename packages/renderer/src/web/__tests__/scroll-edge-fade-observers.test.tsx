import { afterEach, describe, expect, test } from "bun:test";
import { useRef } from "react";
import { useScrollEdgeFade } from "../primitives/scroll-edge-fade.ts";
import { render, waitFor } from "./test-utils.tsx";

const observed = new Set<Element>();

class TrackingResizeObserver {
  observe(target: Element): void {
    observed.add(target);
  }
  unobserve(target: Element): void {
    observed.delete(target);
  }
  disconnect(): void {
    observed.clear();
  }
}

function Scroller() {
  const ref = useRef<HTMLDivElement>(null);
  useScrollEdgeFade(ref, "y");
  return (
    <div ref={ref} data-testid="scroller">
      <span id="first">first</span>
      <span id="second">second</span>
    </div>
  );
}

describe("useScrollEdgeFade child observation", () => {
  const original = globalThis.ResizeObserver;
  afterEach(() => {
    globalThis.ResizeObserver = original;
    observed.clear();
  });

  test("a removed child is no longer held by the resize observer", async () => {
    globalThis.ResizeObserver = TrackingResizeObserver as unknown as typeof ResizeObserver;
    const view = render(<Scroller />);
    const scroller = view.getByTestId("scroller");
    const first = scroller.querySelector("#first");
    const second = scroller.querySelector("#second");
    if (first === null || second === null) throw new Error("fixture children missing");
    expect(observed.has(first)).toBe(true);
    first.remove();
    await waitFor(() => expect(observed.has(first)).toBe(false));
    expect(observed.has(second)).toBe(true);
  });
});
