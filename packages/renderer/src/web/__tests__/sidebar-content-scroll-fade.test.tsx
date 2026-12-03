// happy-dom computes no layout, so scrollHeight/clientHeight are stubbed per test.

import { describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { createRef } from "react";
import { SidebarContent } from "../ui/sidebar.tsx";
import { render, screen } from "./test-utils.tsx";

function stubDimension(el: HTMLElement, prop: "scrollHeight" | "clientHeight", value: number) {
  Object.defineProperty(el, prop, { configurable: true, value });
}

function renderNav(): HTMLElement {
  render(<SidebarContent data-testid="nav">x</SidebarContent>);
  return screen.getByTestId("nav");
}

describe("SidebarContent scroll fade", () => {
  test("no overflow: no mask", () => {
    const el = renderNav();
    stubDimension(el, "scrollHeight", 300);
    stubDimension(el, "clientHeight", 300);
    fireEvent.scroll(el);
    expect(el.style.maskImage).toBeFalsy();
    expect(el.getAttribute("data-scroll-end")).toBeNull();
  });

  test("overflow at the top: fades only the bottom edge", () => {
    const el = renderNav();
    stubDimension(el, "scrollHeight", 800);
    stubDimension(el, "clientHeight", 300);
    el.scrollTop = 0;
    fireEvent.scroll(el);
    expect(el.style.maskImage).toContain("to top");
    expect(el.getAttribute("data-scroll-end")).toBe("");
  });

  test("scrolled to the very bottom: no mask at the bottom, fades only the top edge", () => {
    const el = renderNav();
    stubDimension(el, "scrollHeight", 800);
    stubDimension(el, "clientHeight", 300);
    el.scrollTop = 500;
    fireEvent.scroll(el);
    expect(el.getAttribute("data-scroll-end")).toBeNull();
    expect(el.style.maskImage).toContain("to bottom");
    expect(el.style.maskImage).not.toContain("calc(100%");
  });

  test("scrolled to the middle: fades both edges", () => {
    const el = renderNav();
    stubDimension(el, "scrollHeight", 800);
    stubDimension(el, "clientHeight", 300);
    el.scrollTop = 200;
    fireEvent.scroll(el);
    expect(el.style.maskImage).toContain("calc(100%");
  });
});

describe("SidebarContent caller ref", () => {
  test("a caller ref receives the element and the fade still measures", () => {
    const callerRef = createRef<HTMLDivElement>();
    render(
      <SidebarContent ref={callerRef} data-testid="nav">
        x
      </SidebarContent>,
    );
    const el = screen.getByTestId("nav");
    expect(el === callerRef.current).toBe(true);
    stubDimension(el, "scrollHeight", 800);
    stubDimension(el, "clientHeight", 300);
    el.scrollTop = 0;
    fireEvent.scroll(el);
    expect(el.getAttribute("data-scroll-end")).toBe("");
  });
});
